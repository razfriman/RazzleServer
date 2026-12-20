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

/**
 * v40 placed these items elsewhere. Saves made on v40 data are moved to the
 * v55 items when the database is upgraded.
 */
export const fromV40 = new Map<number, number>([
  [2080000, cheapMegaphone],
  [2081000, megaphone],
  [2082000, 5072000],
  [2140000, 5200000],
  [2140001, 5200001],
  [2140002, 5200002],
  [2150000, congratulatorySong],
  [2170000, 5040000],
  [2180000, apReset],
  [2090000, 5120000],
  [2090001, 5120001],
  [2090002, 5120002],
  [2090003, 5120003],
  [2090004, 5120004],
  [2090005, 5120005],
  [2090006, 5120006],
  [2090007, 5120007],
  [2090008, 5120008],
  [4060000, 5140000],
  [4060001, 5140001],
  [4060002, 5140002],
  [4060003, 5140003],
  [4060004, 5140004],
]);
