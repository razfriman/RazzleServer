// Second-chance eviction. A hot sprite can be used hundreds of times in a
// single frame. Mark hits in place, touching Map order only under pressure.
export class ArtCache<T> {
  private readonly entries = new Map<string, { value: T; weight: number; used: boolean }>();
  private readonly limit: number;
  private readonly capacity: number;
  private weight = 0;
  constructor(limit: number, capacity = limit) {
    this.limit = limit;
    this.capacity = capacity;
  }
  get(key: string) {
    const entry = this.entries.get(key);
    if (entry) entry.used = true;
    return entry?.value;
  }
  has(key: string) {
    return this.entries.has(key);
  }
  delete(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.weight -= entry.weight;
  }
  clear() {
    this.entries.clear();
    this.weight = 0;
  }
  set(key: string, value: T, weight = 1) {
    this.delete(key);
    this.entries.set(key, { value, weight, used: false });
    this.weight += weight;
    // Keep at least the newest image so even an oversized asset can be drawn.
    if (this.entries.size > 1 && (this.entries.size > this.limit || this.weight > this.capacity)) {
      for (const [id, item] of this.entries) {
        this.entries.delete(id);
        if (item.used || id === key) {
          item.used = false;
          this.entries.set(id, item);
        } else this.weight -= item.weight;
        if (this.entries.size <= 1 || (this.entries.size <= this.limit && this.weight <= this.capacity))
          break;
      }
    }
  }
}
