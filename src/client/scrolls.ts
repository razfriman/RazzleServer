// Which upgrade scroll goes on what, shared by the server and the browser.

/** Used beside another scroll, it keeps the upgrade slot when that one fails. */
export const whiteScroll = 2340000;
export const isScroll = (id: number) => Math.floor(id / 10000) === 204;
/** The kind of equipment a scroll is for, as the first three digits of its id: 130 for one-handed swords. */
export const scrollKind = (id: number) => 100 + (Math.floor(id / 100) % 100);
export const scrollFits = (scroll: number, gear: number) =>
  Math.floor(gear / 10000) === scrollKind(scroll);
