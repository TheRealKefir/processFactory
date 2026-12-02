import { describe, expect, it } from 'vitest';
import { placeBufferAnnotations, screenBoxToSvg } from './bufferPlaybackGeometry';

describe('screen-space buffer annotations', () => {
  it('uses measured text size and keeps a leader anchored to its own edge', () => {
    const result = placeBufferAnnotations([{ edgeId: 'own', width: 180, height: 90, anchors: [{ x: 300, y: 200 }] }], [], { x: 0, y: 0, width: 800, height: 600 });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ edgeId: 'own', width: 180, height: 90, leader: [{ x: 300, y: 200 }, expect.any(Object)] });
  });
  it('reserves existing objects and earlier labels with an eight pixel gap', () => {
    const requests = ['one', 'two'].map(edgeId => ({ edgeId, width: 120, height: 70, anchors: [{ x: 300, y: 200 }] }));
    const obstacles = [{ x: 240, y: 100, width: 120, height: 80 }];
    const result = placeBufferAnnotations(requests, obstacles, { x: 0, y: 0, width: 800, height: 600 });
    expect(result).toHaveLength(2);
    for (let index = 0; index < result.length; index++) {
      const current = result[index]!;
      for (const obstacle of [...obstacles, ...result.slice(0, index)]) {
        expect(current.x >= obstacle.x + obstacle.width + 8 || current.x + current.width + 8 <= obstacle.x
          || current.y >= obstacle.y + obstacle.height + 8 || current.y + current.height + 8 <= obstacle.y).toBe(true);
      }
    }
    expect(requests.map(request => request.edgeId)).toEqual(['one', 'two']);
  });
  it('omits oversized, clipped and obstructed labels instead of resizing or moving the graph', () => {
    const viewport = { x: 0, y: 0, width: 320, height: 250 };
    expect(placeBufferAnnotations([{ edgeId: 'wide', width: 400, height: 90, anchors: [{ x: 100, y: 100 }] }], [], viewport)).toEqual([]);
    expect(placeBufferAnnotations([{ edgeId: 'offscreen', width: 120, height: 70, anchors: [{ x: -10, y: 100 }] }], [], viewport)).toEqual([]);
    expect(placeBufferAnnotations([{ edgeId: 'blocked', width: 120, height: 70, anchors: [{ x: 100, y: 100 }] }], [viewport], viewport)).toEqual([]);
  });
});

describe('client rectangle to SVG coordinates', () => {
  it.each([.5, 2])('removes external scale %s and translation from a measured rectangle', scale => {
    expect(screenBoxToSvg({ x: 120 + 40 * scale, y: 80 + 250 * scale, width: 180 * scale, height: 80 * scale },
      { a: scale, b: 0, c: 0, d: scale, e: 120, f: 80 })).toEqual({ x: 40, y: 250, width: 180, height: 80 });
  });
  it('bounds all four transformed corners and refuses non-invertible measurements', () => {
    expect(screenBoxToSvg({ x: 10, y: 20, width: 30, height: 40 },
      { a: 1, b: 0, c: 1, d: 1, e: 0, f: 0 })).toEqual({ x: -50, y: 20, width: 70, height: 40 });
    expect(screenBoxToSvg({ x: 0, y: 0, width: 30, height: 40 },
      { a: 0, b: 0, c: 0, d: 0, e: 0, f: 0 })).toBeNull();
  });
});
