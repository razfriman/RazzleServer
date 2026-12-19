let ctx: AudioContext | undefined;
let enabled = false;
export function tone(frequency: number, duration = 0.09, delay = 0) {
  if (!enabled || !ctx) return;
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
export function toggle() {
  ctx ??= new AudioContext();
  void ctx.resume();
  enabled = !enabled;
  tone(660, 0.22);
  tone(990, 0.28, 0.1);
  return enabled;
}
