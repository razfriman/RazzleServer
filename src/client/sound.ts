import { ArtCache } from './cache.ts';
import * as art from './art.ts';

let ctx: AudioContext | undefined;
const key = 'razzle.sound.v1';
// Sound starts on unless the player turned it off before.
let enabled = (() => {
  try {
    return localStorage.getItem(key) !== 'off';
  } catch {
    return true;
  }
})();
export const soundOn = () => enabled;
// Music and effects volumes from 0 to 1, kept between visits.
const volumeKey = 'razzle.volume.v1';
const levels: { music: number; effects: number } = (() => {
  const fallback = { music: 0.35, effects: 0.6 };
  try {
    const saved = JSON.parse(localStorage.getItem(volumeKey) ?? 'null') as typeof fallback | null;
    return saved && typeof saved.music === 'number' && typeof saved.effects === 'number'
      ? saved
      : fallback;
  } catch {
    return fallback;
  }
})();
export const volume = () => ({ ...levels });
export function setVolume(kind: 'music' | 'effects', value: number) {
  levels[kind] = Math.max(0, Math.min(1, value));
  bgm.volume = levels.music;
  if (effects) effects.gain.value = levels.effects;
  try {
    localStorage.setItem(volumeKey, JSON.stringify(levels));
  } catch {
    // Volumes last for this visit.
  }
}
// Browsers start audio only after the first click or key press.
function unlock() {
  ctx ??= new AudioContext();
  void ctx.resume();
  sync();
  if (ctx.state === 'running' || !bgm.paused) {
    removeEventListener('pointerdown', unlock, true);
    removeEventListener('keydown', unlock, true);
  }
}
addEventListener('pointerdown', unlock, true);
addEventListener('keydown', unlock, true);
const bgm = new Audio();
bgm.loop = true;
bgm.volume = levels.music;
let track: string | undefined;
// Sounds have no gap marking: in either replacement mode they use ours where we have them.
const url = (name: string) =>
  '/wz/sound/' +
  name.split('/').map(encodeURIComponent).join('/') +
  '.mp3' +
  (art.artMode() === 'mark' ? art.artQuery().replace('mark', 'new') : art.artQuery());
art.onArtMode(() => {
  buffers.clear();
  sync();
});

// Synthesized tones stand in only when no client archive is installed.
export function tone(frequency: number, duration = 0.09, delay = 0) {
  if (!enabled || !ctx || art.available) return;
  const t = ctx.currentTime + delay,
    osc = ctx.createOscillator(),
    gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = frequency;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(0.13, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + duration);
}

// Decoded effects keyed by name. A missing sound resolves to null once.
const buffers = new ArtCache<Promise<AudioBuffer | null>>(256, 32 * 1024 * 1024);
let effects: GainNode | undefined;
/** Play a client sound effect such as "Weapon/swordL/Attack" or "Game/PickUpItem". */
export function sfx(name: string | undefined) {
  if (!name || !enabled || !ctx || !art.available) return;
  const audio = ctx;
  let buffer = buffers.get(name);
  if (!buffer) {
    buffer = fetch(url(name))
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((b) => (b ? audio.decodeAudioData(b) : null))
      .catch(() => null);
    const loading = buffer;
    buffers.set(name, loading);
    void loading.then((b) => {
      if (b && buffers.get(name) === loading)
        buffers.set(name, loading, b.length * b.numberOfChannels * 4);
    });
  }
  void buffer.then((b) => {
    if (!b || !enabled) return;
    if (!effects) {
      effects = audio.createGain();
      effects.gain.value = levels.effects;
      effects.connect(audio.destination);
    }
    const source = audio.createBufferSource();
    source.buffer = b;
    source.connect(effects);
    source.start();
  });
}

function sync() {
  const src = enabled && track && art.available ? url(track) : '';
  if (!src) return bgm.pause();
  if (!bgm.src.endsWith(src)) bgm.src = src;
  void bgm.play().catch(() => undefined);
}
/** Play the field's background music from the client, such as "Bgm00/FloralLife". */
export function music(name: string | undefined) {
  track = name;
  sync();
}
export function toggle() {
  ctx ??= new AudioContext();
  void ctx.resume();
  enabled = !enabled;
  try {
    localStorage.setItem(key, enabled ? 'on' : 'off');
  } catch {
    // Storage is optional.
  }
  sfx('UI/BtMouseClick');
  tone(660, 0.22);
  tone(990, 0.28, 0.1);
  sync();
  return enabled;
}
