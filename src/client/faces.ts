// The expressions a character can pull, by their numbers, as v55's face art
// names them. The first seven are everyone's; the rest are cash items that
// begin at 5160000. Shared by the server and the browser.
export const faces = [
  'hit',
  'smile',
  'troubled',
  'cry',
  'angry',
  'bewildered',
  'stunned',
  'vomit',
  'oops',
  'cheers',
  'chu',
  'wink',
  'pain',
  'glitter',
  'blaze',
  'shine',
  'love',
  'despair',
  'hum',
  'bowing',
  'hot',
  'dam',
] as const;
/** How many of them need no item. */
export const freeFaces = 7;
/** The expression a cash item gives, by number from 1. */
export function faceOf(item: number) {
  const n = item - 5160000 + freeFaces + 1;
  return n > freeFaces && n <= faces.length ? n : undefined;
}
/** The cash item an expression needs, if any. */
export const faceItem = (n: number) => (n > freeFaces ? 5160000 + n - freeFaces - 1 : undefined);
/** How long one lasts, in milliseconds. */
export const faceTime = 5000;
