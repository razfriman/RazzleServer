// How many device pixels to draw the field's art with for each CSS pixel: all
// the screen has, unless that is more than its graphics can fill in time. Then
// slightly softer art that moves smoothly is the better choice. Words and bars
// have a canvas of their own and never lose a pixel.
const steps = [Infinity, 2, 1.5, 1];
/** Frames to judge by (or this many milliseconds, if sooner), and to let pass after a change while pictures are made anew. */
const judged = 120,
  longest = 3000,
  settling = 20;
/** The average frame, in milliseconds, past which play is no longer smooth. */
const slow = 26;

export class Sharpness {
  private step = 0;
  private count = -settling;
  private total = 0;
  private slowRuns = 0;
  /** The average frame before the step being tried. */
  private before = 0;
  private done = false;

  /** The most device pixels per CSS pixel to draw at. */
  get cap() {
    return steps[this.step]!;
  }
  /** Start judging afresh, as when a new field opens and its art is still arriving. */
  rest() {
    this.count = -settling;
    this.total = 0;
    this.slowRuns = 0;
  }
  /** Take in the time since the last frame, on a screen of this density. */
  frame(ms: number, density: number) {
    // A pause that long is a hidden tab or a dragged window, not slow drawing.
    if (this.done || ms > 250) return;
    if (++this.count <= 0) return;
    this.total += ms;
    if (this.count < judged && this.total < longest) return;
    const mean = this.total / this.count;
    this.count = this.total = 0;
    if (this.before) {
      // Fewer pixels didn't help, so they weren't the trouble: a phone saving
      // power, say, shows thirty frames a second whatever it is given.
      if (mean > this.before * 0.85) {
        this.step--;
        this.done = true;
      }
      this.before = 0;
      return;
    }
    // One slow stretch may be anything; two in a row are worth acting on.
    this.slowRuns = mean > slow ? this.slowRuns + 1 : 0;
    if (this.slowRuns < 2) return;
    const next = steps.findIndex((s) => s < Math.min(density, this.cap));
    if (next < 0) return;
    this.before = mean;
    this.step = next;
    this.rest();
  }
}
