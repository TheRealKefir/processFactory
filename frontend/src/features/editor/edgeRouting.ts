export interface RoutePoint {
  x: number;
  y: number;
}

export interface RouteObstacle {
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OrthogonalEdgeInput {
  id: string;
  fromId: string;
  toId: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  fromBox?: RouteObstacle;
  toBox?: RouteObstacle;
  preferredLane?: number;
}

export interface RoutedOrthogonalEdge {
  id: string;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  mx: number;
  labelY: number;
  points: RoutePoint[];
  pathD: string;
}

const fmt = (n: number) => Math.round(n * 10) / 10;

/**
 * Simplifies an orthogonal polyline (removing zero-length segments and collinear midpoints)
 * and replaces every 90-degree corner with a smooth quadratic Bezier bend of `cornerRadius`.
 */
export function buildRoundedOrthogonalPath(rawPoints: readonly RoutePoint[], cornerRadius = 12): string {
  if (!rawPoints.length) return '';
  const deduped: RoutePoint[] = [];
  for (const pt of rawPoints) {
    const prev = deduped.at(-1);
    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 0.5) {
      deduped.push({ x: pt.x, y: pt.y });
    }
  }
  const clean: RoutePoint[] = [];
  for (const pt of deduped) {
    while (clean.length >= 2) {
      const a = clean.at(-2)!, b = clean.at(-1)!;
      const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - pt.x) < 0.5 && (b.y - a.y) * (pt.y - b.y) >= 0;
      const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - pt.y) < 0.5 && (b.x - a.x) * (pt.x - b.x) >= 0;
      if (sameX || sameY) clean.pop();
      else break;
    }
    clean.push(pt);
  }
  if (clean.length === 1) return `M${fmt(clean[0]!.x)} ${fmt(clean[0]!.y)}`;
  if (clean.length === 2) return `M${fmt(clean[0]!.x)} ${fmt(clean[0]!.y)}L${fmt(clean[1]!.x)} ${fmt(clean[1]!.y)}`;

  let d = `M${fmt(clean[0]!.x)} ${fmt(clean[0]!.y)}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1]!, curr = clean[i]!, next = clean[i + 1]!;
    const dx1 = curr.x - prev.x, dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x, dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1), len2 = Math.hypot(dx2, dy2);
    const r = Math.min(cornerRadius, len1 / 2, len2 / 2);
    if (r < 1) {
      d += `L${fmt(curr.x)} ${fmt(curr.y)}`;
      continue;
    }
    const enterX = curr.x - (dx1 / len1) * r;
    const enterY = curr.y - (dy1 / len1) * r;
    const exitX = curr.x + (dx2 / len2) * r;
    const exitY = curr.y + (dy2 / len2) * r;
    d += `L${fmt(enterX)} ${fmt(enterY)}Q${fmt(curr.x)} ${fmt(curr.y)} ${fmt(exitX)} ${fmt(exitY)}`;
  }
  const last = clean.at(-1)!;
  d += `L${fmt(last.x)} ${fmt(last.y)}`;
  return d;
}

interface VerticalSegment {
  x: number;
  y1: number;
  y2: number;
}

interface HorizontalSegment {
  y: number;
  x1: number;
  x2: number;
}

function rangesOverlap(a1: number, a2: number, b1: number, b2: number, pad = 2): boolean {
  const minA = Math.min(a1, a2), maxA = Math.max(a1, a2);
  const minB = Math.min(b1, b2), maxB = Math.max(b1, b2);
  return maxA + pad > minB && maxB + pad > minA;
}

function verticalHitsObstacle(x: number, y1: number, y2: number, obstacles: readonly RouteObstacle[], ignoreA?: string, ignoreB?: string): boolean {
  const minY = Math.min(y1, y2), maxY = Math.max(y1, y2);
  return obstacles.some(box => {
    if (box.id && (box.id === ignoreA || box.id === ignoreB)) return false;
    return x > box.x - 10 && x < box.x + box.width + 10 && maxY > box.y - 8 && minY < box.y + box.height + 8;
  });
}

function horizontalHitsObstacle(y: number, x1: number, x2: number, obstacles: readonly RouteObstacle[], ignoreA?: string, ignoreB?: string): RouteObstacle | undefined {
  const minX = Math.min(x1, x2), maxX = Math.max(x1, x2);
  return obstacles.find(box => {
    if (box.id && (box.id === ignoreA || box.id === ignoreB)) return false;
    return y > box.y - 8 && y < box.y + box.height + 8 && maxX > box.x - 8 && minX < box.x + box.width + 8;
  });
}

/**
 * Routes a set of edges orthogonally without overlapping segments and with smooth rounded bends.
 * Supports both forward flows (left-to-right) and row-wrap / backward flows (right-to-left).
 */
export function routeOrthogonalEdges(
  inputs: readonly OrthogonalEdgeInput[],
  obstacles: readonly RouteObstacle[],
  cornerRadius = 12,
): RoutedOrthogonalEdge[] {
  if (!inputs.length) return [];

  // 1. Distribute exit (ay) and entry (by) ports when multiple edges share a node side,
  //    preventing overlapping horizontal stubs and unnecessary crossings.
  const outGroups = new Map<string, OrthogonalEdgeInput[]>();
  const inGroups = new Map<string, OrthogonalEdgeInput[]>();
  for (const item of inputs) {
    if (item.fromBox) {
      const list = outGroups.get(item.fromId) ?? [];
      list.push(item);
      outGroups.set(item.fromId, list);
    }
    if (item.toBox) {
      const list = inGroups.get(item.toId) ?? [];
      list.push(item);
      inGroups.set(item.toId, list);
    }
  }

  const exitY = new Map<string, number>();
  for (const list of outGroups.values()) {
    if (list.length <= 1) continue;
    const sorted = [...list].sort((a, b) => a.by - b.by || a.bx - b.bx);
    const box = sorted[0]!.fromBox!;
    const step = Math.min(16, Math.max(8, (box.height - 28) / Math.max(1, sorted.length - 1)));
    sorted.forEach((edge, idx) => {
      const offset = (idx - (sorted.length - 1) / 2) * step;
      const y = Math.max(box.y + 14, Math.min(box.y + box.height - 14, edge.ay + offset));
      exitY.set(edge.id, y);
    });
  }

  const entryY = new Map<string, number>();
  for (const list of inGroups.values()) {
    if (list.length <= 1) continue;
    const sorted = [...list].sort((a, b) => a.ay - b.ay || a.ax - b.ax);
    const box = sorted[0]!.toBox!;
    const step = Math.min(16, Math.max(8, (box.height - 28) / Math.max(1, sorted.length - 1)));
    sorted.forEach((edge, idx) => {
      const offset = (idx - (sorted.length - 1) / 2) * step;
      const y = Math.max(box.y + 14, Math.min(box.y + box.height - 14, edge.by + offset));
      entryY.set(edge.id, y);
    });
  }

  const usedVerticals: VerticalSegment[] = [];
  const usedHorizontals: HorizontalSegment[] = [];
  const VERTICAL_GAP = 18;
  const HORIZONTAL_GAP = 16;

  const isVerticalFree = (x: number, y1: number, y2: number) =>
    !usedVerticals.some(seg => Math.abs(seg.x - x) < VERTICAL_GAP && rangesOverlap(y1, y2, seg.y1, seg.y2));

  const isHorizontalFree = (y: number, x1: number, x2: number) =>
    !usedHorizontals.some(seg => Math.abs(seg.y - y) < HORIZONTAL_GAP && rangesOverlap(x1, x2, seg.x1, seg.x2));

  const reserveSegments = (pts: readonly RoutePoint[]) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!, b = pts[i + 1]!;
      if (Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) >= 2) {
        usedVerticals.push({ x: a.x, y1: Math.min(a.y, b.y), y2: Math.max(a.y, b.y) });
      } else if (Math.abs(a.y - b.y) < 0.5 && Math.abs(a.x - b.x) >= 2) {
        usedHorizontals.push({ y: a.y, x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x) });
      }
    }
  };

  return inputs.map(input => {
    const ax = input.ax;
    const ay = exitY.get(input.id) ?? input.ay;
    const bx = input.bx;
    const by = entryY.get(input.id) ?? input.by;
    const laneOffset = (input.preferredLane ?? 0) * VERTICAL_GAP;

    // Case A: Forward left-to-right flow with room for a clean vertical channel
    if (bx >= ax + 24) {
      // Straight horizontal line if aligned and unobstructed
      if (Math.abs(ay - by) < 1 && !horizontalHitsObstacle(ay, ax + 4, bx - 4, obstacles, input.fromId, input.toId) && isHorizontalFree(ay, ax + 4, bx - 4)) {
        const mx = (ax + bx) / 2;
        const points: RoutePoint[] = [{ x: ax, y: ay }, { x: bx, y: by }];
        reserveSegments(points);
        return { id: input.id, ax, ay, bx, by, mx, labelY: ay, points, pathD: buildRoundedOrthogonalPath(points, cornerRadius) };
      }

      const minX = ax + 10;
      const maxX = Math.max(minX, bx - 10);
      const baseMx = Math.max(minX, Math.min(maxX, (ax + bx) / 2 + laneOffset));

      // Search candidate vertical channels outward from baseMx; adapt spacing in narrow column gaps
      let chosenMx = baseMx;
      const findCleanMx = (requireNoObstacle: boolean, gap: number) => {
        const offsets = [0];
        for (let k = 1; k <= 20; k++) offsets.push(k * gap, -k * gap);
        const freeAtGap = (x: number, y1: number, y2: number) =>
          !usedVerticals.some(seg => Math.abs(seg.x - x) < gap - 0.5 && rangesOverlap(y1, y2, seg.y1, seg.y2));
        for (const delta of offsets) {
          const candidate = baseMx + delta;
          if (candidate < minX || candidate > maxX) continue;
          if (!freeAtGap(candidate, ay, by)) continue;
          if (requireNoObstacle && verticalHitsObstacle(candidate, ay, by, obstacles, input.fromId, input.toId)) continue;
          if (requireNoObstacle && (
            horizontalHitsObstacle(ay, ax + 4, candidate, obstacles, input.fromId, input.toId) ||
            horizontalHitsObstacle(by, candidate, bx - 4, obstacles, input.fromId, input.toId)
          )) continue;
          return candidate;
        }
        return null;
      };

      const cleanMx = findCleanMx(true, VERTICAL_GAP) ?? findCleanMx(true, 11) ?? findCleanMx(true, 7);
      if (cleanMx !== null) {
        chosenMx = cleanMx;
        const points: RoutePoint[] = [
          { x: ax, y: ay },
          { x: chosenMx, y: ay },
          { x: chosenMx, y: by },
          { x: bx, y: by },
        ];
        reserveSegments(points);
        return {
          id: input.id, ax, ay, bx, by, mx: chosenMx, labelY: Math.min(ay, by),
          points, pathD: buildRoundedOrthogonalPath(points, cornerRadius),
        };
      }

      // If direct 3-segment Z-path hits an intermediate obstacle horizontally, detour via a clear horizontal corridor midY
      const blocking = horizontalHitsObstacle(ay, ax + 4, bx - 4, obstacles, input.fromId, input.toId)
        ?? horizontalHitsObstacle(by, ax + 4, bx - 4, obstacles, input.fromId, input.toId);
      if (blocking) {
        const outX = Math.min(maxX, ax + 20);
        const inX = Math.max(minX, bx - 20);
        const aboveY = blocking.y - 22;
        const belowY = blocking.y + blocking.height + 22;
        let midY = Math.abs(ay - aboveY) + Math.abs(by - aboveY) <= Math.abs(ay - belowY) + Math.abs(by - belowY) ? aboveY : belowY;
        for (let k = 0; k <= 8; k++) {
          const candidateY = midY + (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * HORIZONTAL_GAP;
          if (isHorizontalFree(candidateY, outX, inX) && !horizontalHitsObstacle(candidateY, outX, inX, obstacles)) {
            midY = candidateY;
            break;
          }
        }
        const points: RoutePoint[] = [
          { x: ax, y: ay },
          { x: outX, y: ay },
          { x: outX, y: midY },
          { x: inX, y: midY },
          { x: inX, y: by },
          { x: bx, y: by },
        ];
        reserveSegments(points);
        return {
          id: input.id, ax, ay, bx, by, mx: (outX + inX) / 2, labelY: Math.min(ay, by, midY),
          points, pathD: buildRoundedOrthogonalPath(points, cornerRadius),
        };
      }

      // Fallback de-collided Z-path even in tight gaps
      chosenMx = findCleanMx(false, VERTICAL_GAP) ?? findCleanMx(false, 10) ?? findCleanMx(false, 6) ?? baseMx;
      const points: RoutePoint[] = [
        { x: ax, y: ay },
        { x: chosenMx, y: ay },
        { x: chosenMx, y: by },
        { x: bx, y: by },
      ];
      reserveSegments(points);
      return {
        id: input.id, ax, ay, bx, by, mx: chosenMx, labelY: Math.min(ay, by),
        points, pathD: buildRoundedOrthogonalPath(points, cornerRadius),
      };
    }

    // Case B: Wrap-around / Row-to-Row / Backward flow (bx < ax + 24, e.g. Step 3 -> Step 4 across rows)
    let outX = ax + 22;
    for (let k = 0; k < 10; k++) {
      const candidate = ax + 22 + k * VERTICAL_GAP;
      if (isVerticalFree(candidate, ay, (ay + by) / 2)) { outX = candidate; break; }
    }
    let inX = bx - 22;
    for (let k = 0; k < 10; k++) {
      const candidate = bx - 22 - k * VERTICAL_GAP;
      if (isVerticalFree(candidate, (ay + by) / 2, by)) { inX = candidate; break; }
    }

    const fromBottom = input.fromBox ? input.fromBox.y + input.fromBox.height : ay + 40;
    const fromTop = input.fromBox ? input.fromBox.y : ay - 40;
    const toTop = input.toBox ? input.toBox.y : by - 40;
    const toBottom = input.toBox ? input.toBox.y + input.toBox.height : by + 40;

    let baseMidY: number;
    if (toTop >= fromBottom + 12) {
      // Clean horizontal gutter right between upper row and lower row!
      baseMidY = (fromBottom + toTop) / 2;
    } else if (fromTop >= toBottom + 12) {
      // Clean horizontal gutter right between lower row and upper row!
      baseMidY = (toBottom + fromTop) / 2;
    } else {
      // Same row wrap-around: route neatly below both boxes
      baseMidY = Math.max(fromBottom, toBottom) + 26;
    }

    let midY = baseMidY;
    for (let k = 0; k <= 12; k++) {
      const delta = k === 0 ? 0 : (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * HORIZONTAL_GAP;
      const candidateY = baseMidY + delta;
      if (!isHorizontalFree(candidateY, outX, inX)) continue;
      if (!horizontalHitsObstacle(candidateY, outX, inX, obstacles)) {
        midY = candidateY;
        break;
      }
    }

    const points: RoutePoint[] = [
      { x: ax, y: ay },
      { x: outX, y: ay },
      { x: outX, y: midY },
      { x: inX, y: midY },
      { x: inX, y: by },
      { x: bx, y: by },
    ];
    reserveSegments(points);
    return {
      id: input.id,
      ax,
      ay,
      bx,
      by,
      mx: (outX + inX) / 2,
      labelY: midY,
      points,
      pathD: buildRoundedOrthogonalPath(points, cornerRadius),
    };
  });
}
