// The v55 client's cash items that do something when used, shared by the server
// and the browser so both agree on what each one is. They live in the cash tab.
// This file sits with the browser client because only that folder is served.

/** What using a special cash item asks for. */
export type SpecialKind = 'megaphone' | 'channel' | 'world' | 'weather' | 'rock' | 'reset' | 'instant';

/** Shouts to everyone on the map. */
export const cheapMegaphone = 5070000;
/** Shouts to everyone on the channel. */
export const megaphone = 5071000;
/** Super, Heart and Skull Megaphones shout to the whole world. */
export const worldMegaphones = [5072000, 5073000, 5074000];
export const teleportRocks = [5040000, 5041000];
export const apReset = 5050000;
export const congratulatorySong = 5100000;
export const mesoSacks = [5200000, 5200001, 5200002];
/** Snow, flowers, fireworks and the other weather that fills a map for a while. */
export const isWeather = (id: number) => id >= 5120000 && id <= 5121999;
/** Store permits: each opens a Free Market stall with its own look, and is kept. */
export const permits = [5140000, 5140001, 5140002, 5140003, 5140004, 5140006];
export const isPermit = (id: number) => permits.includes(id);

export function specialKind(id: number): SpecialKind | undefined {
  if (id === cheapMegaphone) return 'megaphone';
  if (id === megaphone) return 'channel';
  if (worldMegaphones.includes(id)) return 'world';
  if (isWeather(id)) return 'weather';
  if (teleportRocks.includes(id)) return 'rock';
  if (id === apReset) return 'reset';
  if (id === congratulatorySong || mesoSacks.includes(id)) return 'instant';
  return undefined;
}
export const specials = { has: (id: number) => specialKind(id) !== undefined };
