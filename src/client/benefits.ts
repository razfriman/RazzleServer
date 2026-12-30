// The commodity table gives card types but no time zone or hours. The eight
// types divide one UTC day, so a card's window is the same on every channel.
export type Boost = 'exp' | 'drop';
interface Card {
  boost: Boost;
  hours?: number;
  start?: number;
  days?: 'Weekdays' | 'Weekends' | 'Daily';
}
export const cards = new Map<number, Card>([
  [5211048, { boost: 'exp', hours: 4 }],
  [5360042, { boost: 'drop', hours: 4 }],
  [5360000, { boost: 'drop', hours: 24 }],
]);
for (let slot = 0; slot < 8; slot++) {
  const start = slot * 3;
  cards.set(5360001 + slot, { boost: 'drop', start, days: 'Daily' });
  for (const [i, days] of (['Weekdays', 'Weekends', 'Daily'] as const).entries()) {
    const id = slot < 5 ? 5211004 + i * 5 + slot : 5211037 + (slot - 5) * 3 + i;
    cards.set(id, { boost: 'exp', start, days });
  }
}
export function schedule(card: Card) {
  if (card.start === undefined) return card.hours + 'h from purchase';
  return card.days + ' ' + card.start + ':00–' + (card.start + 3) + ':00 UTC';
}
export function active(card: Card, now: number) {
  if (card.start === undefined) return true;
  const date = new Date(now);
  const weekend = date.getUTCDay() === 0 || date.getUTCDay() === 6;
  return (
    (card.days === 'Daily' || weekend === (card.days === 'Weekends')) &&
    Math.floor(date.getUTCHours() / 3) * 3 === card.start
  );
}
export const safetyCharm = 5130000;
export const nameTag = 5170000;
export const isPet = (id: number) => id >= 5000000 && id < 5010000;
export const treats = new Set([
  5240000, 5240001, 5240002, 5240003, 5240004, 5240005, 5240006, 5240007, 5240008, 5240009, 5240010,
  5240012, 5240013, 5240015, 5240017, 5240020,
]);
/** Timed clerk offers. Several serials share the same art but have different durations. */
export const hiredMerchants = new Set([
  5030000, 5030001, 5030002, 5030003, 5030004, 5030005, 5030006, 5030008, 5030010,
]);
export const merchantSlots = 10;
export const isBenefit = (id: number) =>
  hiredMerchants.has(id) || cards.has(id) || id === safetyCharm || id === nameTag || treats.has(id);
