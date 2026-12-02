import { boxesOverlap, type AnnotationBox } from './kpscSymbols';

interface Point { x: number; y: number }
export interface BufferAnnotationRequest { edgeId: string; width: number; height: number; anchors: Point[] }
export interface BufferAnnotationPlacement extends AnnotationBox { edgeId: string; leader: [Point, Point] }

export interface ScreenTransform { a: number; b: number; c: number; d: number; e: number; f: number }

/** DOM client rectangles and SVG text/anchors must share the root SVG coordinate space. */
export function screenBoxToSvg(box: AnnotationBox, matrix: ScreenTransform): AnnotationBox | null {
  const { a, b, c, d, e, f } = matrix;
  const determinant = a * d - b * c;
  if (![box.x, box.y, box.width, box.height, a, b, c, d, e, f, determinant].every(Number.isFinite)
    || determinant === 0 || box.width < 0 || box.height < 0) return null;
  const corners = [
    [box.x, box.y], [box.x + box.width, box.y],
    [box.x, box.y + box.height], [box.x + box.width, box.y + box.height],
  ].map(([x, y]) => ({ x: (d * (x! - e) - c * (y! - f)) / determinant,
    y: (-b * (x! - e) + a * (y! - f)) / determinant }));
  const left = Math.min(...corners.map(point => point.x)), top = Math.min(...corners.map(point => point.y));
  const right = Math.max(...corners.map(point => point.x)), bottom = Math.max(...corners.map(point => point.y));
  return [left, top, right, bottom].every(Number.isFinite)
    ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/** Finite screen-space candidates; clipped or obstructed labels stay available in the table. */
export function placeBufferAnnotations(requests: BufferAnnotationRequest[], obstacles: AnnotationBox[], viewport: AnnotationBox): BufferAnnotationPlacement[] {
  const reserved = [...obstacles], placed: BufferAnnotationPlacement[] = [];
  const inside = (box: AnnotationBox) => box.x >= viewport.x + 8 && box.y >= viewport.y + 8
    && box.x + box.width <= viewport.x + viewport.width - 8 && box.y + box.height <= viewport.y + viewport.height - 8;
  for (const { edgeId, width, height, anchors } of requests) {
    if (![width, height].every(value => Number.isFinite(value) && value > 0)) continue;
    const candidates = anchors.flatMap(anchor => {
      if (!inside({ ...anchor, width: 0, height: 0 }) || reserved.some(box =>
        anchor.x > box.x - 8 && anchor.x < box.x + box.width + 8 && anchor.y > box.y - 8 && anchor.y < box.y + box.height + 8)) return [];
      return [0, 1, 2, 3].flatMap(band => {
        const vertical = 9 + band * (height + 8), horizontal = 9 + band * (width + 8);
        return [
          { x: anchor.x - width / 2, y: anchor.y - vertical - height, end: { x: anchor.x, y: anchor.y - vertical } },
          { x: anchor.x - width / 2, y: anchor.y + vertical, end: { x: anchor.x, y: anchor.y + vertical } },
          { x: anchor.x - horizontal - width, y: anchor.y - height / 2, end: { x: anchor.x - horizontal, y: anchor.y } },
          { x: anchor.x + horizontal, y: anchor.y - height / 2, end: { x: anchor.x + horizontal, y: anchor.y } },
        ].map(box => ({ edgeId, x: box.x, y: box.y, width, height, leader: [anchor, box.end] as [Point, Point] }));
      });
    }).sort((a, b) => Math.hypot(a.leader[0].x - a.leader[1].x, a.leader[0].y - a.leader[1].y)
      - Math.hypot(b.leader[0].x - b.leader[1].x, b.leader[0].y - b.leader[1].y));
    const chosen = candidates.find(box => {
      const [start, end] = box.leader;
      const leader = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.max(1, Math.abs(end.x - start.x)), height: Math.max(1, Math.abs(end.y - start.y)) };
      return inside(box) && reserved.every(obstacle => !boxesOverlap(box, obstacle) && !boxesOverlap(leader, obstacle));
    });
    if (chosen) { placed.push(chosen); reserved.push(chosen); }
  }
  return placed;
}
