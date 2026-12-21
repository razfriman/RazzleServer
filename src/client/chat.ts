// Chat: who hears it, commands typed into it, and megaphones.
import type { ChatTarget } from '../browser/messages.ts';
import { el, log, message } from './page.ts';
import { my } from './state.ts';
import { reset, send } from './controls.ts';

/** A world megaphone: the chat line, and a banner across the top for a few seconds. */
export function shout(text: string, channel?: number) {
  const box = el('shout');
  box.textContent = (channel ? `Ch. ${channel} · ` : '') + text;
  box.hidden = false;
  box.classList.remove('show');
  void box.offsetWidth;
  box.classList.add('show');
  clearTimeout(shoutTimer);
  shoutTimer = window.setTimeout(() => (box.hidden = true), 7000);
}

let shoutTimer = 0;

// Chat goes to the map by default. The button beside the box picks the party,
// guild or buddies instead, and /p, /g, /b, /a, /w name and /r (reply to the
// last whisper) pick for one line.
let chatTo: Exclude<ChatTarget, 'whisper'> = 'all';

export const chatNames: Record<Exclude<ChatTarget, 'all' | 'whisper'>, string> = {
  party: 'Party',
  guild: 'Guild',
  buddy: 'Buddy',
};

const chatOrder = ['all', 'party', 'guild', 'buddy'] as const;

const chatButton = el('sb-target');

chatButton.onclick = () => {
  chatTo = chatOrder[(chatOrder.indexOf(chatTo) + 1) % chatOrder.length]!;
  showChatTarget();
};

function showChatTarget() {
  chatButton.textContent = chatTo === 'all' ? 'All' : chatNames[chatTo];
  chatButton.className = 'c-' + chatTo;
}

el('chat').onsubmit = (e) => {
  e.preventDefault();
  let text = message.value.trim();
  message.value = '';
  message.blur();
  if (!text) return;
  let to: ChatTarget = chatTo;
  let name: string | undefined;
  const m = /^\/(p|g|b|a|w|r)(?:\s+|$)(.*)$/i.exec(text);
  if (m) {
    const key = m[1]!.toLowerCase();
    text = m[2]!.trim();
    if (key === 'w') {
      const w = /^(\S+)\s+(.+)$/.exec(text);
      if (!w) return log('Whisper with /w name message.');
      [name, text] = [w[1]!, w[2]!];
      to = 'whisper';
    } else if (key === 'r') {
      if (!my.lastWhisper) return log('Nobody has whispered to you yet.');
      [name, to] = [my.lastWhisper, 'whisper'];
    } else
      to = ({ p: 'party', g: 'guild', b: 'buddy', a: 'all' } as const)[key as 'p' | 'g' | 'b' | 'a'];
    if (!text) return;
  }
  send({ type: 'chat', text, ...(to !== 'all' && { to }), ...(name && { name }) });
};

message.onfocus = reset;
