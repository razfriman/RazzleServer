import test from 'node:test';
import assert from 'node:assert/strict';
import { Turf } from '../src/client/turf.ts';

test('terrain reuses tiles until the viewport crosses an edge and releases them on resize or exit', (t) => {
  let baked = 0,
    closed = 0;
  const positions: number[] = [];
  const pen = {
    save() {},
    restore() {},
    setTransform() {},
    drawImage(_: unknown, x: number) {
      positions.push(x);
    },
  } as unknown as CanvasRenderingContext2D;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  class Canvas {
    getContext() {
      return pen;
    }
    transferToImageBitmap() {
      return {
        close() {
          closed++;
        },
      };
    }
  }
  Object.defineProperty(globalThis, 'OffscreenCanvas', { configurable: true, value: Canvas });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'OffscreenCanvas', original);
    else Reflect.deleteProperty(globalThis, 'OffscreenCanvas');
  });
  const turf = new Turf([
    {
      left: 0,
      top: 0,
      right: 60000,
      bottom: 200,
      draw: () => {
        baked++;
      },
    },
  ]);
  turf.draw(pen, 1, 0, 0, 400, 200);
  turf.draw(pen, 1, -10, 0, 400, 200);
  turf.draw(pen, 1, -200, 0, 400, 200);
  assert.deepEqual(positions, [0, -10, -200, 312]);
  assert.equal(baked, 2);
  for (let i = 2; i < 55; i++) turf.draw(pen, 1, -512 * i, 0, 400, 200);
  assert.equal(baked - closed, 48);
  turf.draw(pen, 2, 0, 0, 400, 200);
  assert.equal(baked - closed, 1);
  turf.close();
  turf.close();
  assert.equal(baked, closed);
});
