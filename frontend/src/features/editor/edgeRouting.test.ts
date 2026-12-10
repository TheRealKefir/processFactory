import { describe, expect, it } from 'vitest';
import { buildRoundedOrthogonalPath, routeOrthogonalEdges, type RouteObstacle } from './edgeRouting';

describe('orthogonal non-overlapping rounded edge routing', () => {
  it('rounds 90-degree bends with quadratic curves instead of sharp right angles', () => {
    const d = buildRoundedOrthogonalPath([
      { x: 100, y: 100 },
      { x: 200, y: 100 },
      { x: 200, y: 240 },
      { x: 320, y: 240 },
    ], 14);
    expect(d).toContain('Q200 100');
    expect(d).toContain('Q200 240');
    expect(d.endsWith('L320 240')).toBe(true);
  });

  it('separates vertical lanes and entry ports when multiple parallel nodes feed the same target column', () => {
    const m1: RouteObstacle = { id: 'm1', x: 580, y: 380, width: 180, height: 80 };
    const m2: RouteObstacle = { id: 'm2', x: 580, y: 500, width: 180, height: 80 };
    const pack: RouteObstacle = { id: 'pack', x: 815, y: 260, width: 180, height: 80 };

    const routed = routeOrthogonalEdges([
      { id: 'e1', fromId: 'm1', toId: 'pack', ax: 760, ay: 420, bx: 815, by: 300, fromBox: m1, toBox: pack },
      { id: 'e2', fromId: 'm2', toId: 'pack', ax: 760, ay: 540, bx: 815, by: 300, fromBox: m2, toBox: pack },
    ], [m1, m2, pack], 14);

    expect(routed).toHaveLength(2);
    expect(Math.abs(routed[0]!.mx - routed[1]!.mx)).toBeGreaterThanOrEqual(6);
    expect(routed[0]!.by).not.toBe(routed[1]!.by);
    expect(routed[0]!.pathD).toContain('Q');
    expect(routed[1]!.pathD).toContain('Q');
  });

  it('routes workstation row-wrapping step dependencies orthogonally through the inter-row gutter with rounded bends', () => {
    // 3x2 grid of steps inside a workstation: step 3 (row 1, col 3) -> step 4 (row 2, col 1)
    const steps: RouteObstacle[] = [
      { id: 's1', x: 100, y: 100, width: 180, height: 80 },
      { id: 's2', x: 340, y: 100, width: 180, height: 80 },
      { id: 's3', x: 580, y: 100, width: 180, height: 80 },
      { id: 's4', x: 100, y: 240, width: 180, height: 80 },
    ];
    const [routed] = routeOrthogonalEdges([
      {
        id: 'dep-3-4',
        fromId: 's3',
        toId: 's4',
        ax: 760,
        ay: 140,
        bx: 100,
        by: 280,
        fromBox: steps[2],
        toBox: steps[3],
      },
    ], steps, 14);

    expect(routed).toBeDefined();
    // Must be an orthogonal snake path (6 points = 4 rounded 90-degree corners), never a diagonal straight line
    expect(routed!.points).toHaveLength(6);
    for (let i = 0; i < routed!.points.length - 1; i++) {
      const a = routed!.points[i]!, b = routed!.points[i + 1]!;
      expect(Math.abs(a.x - b.x) < 0.5 || Math.abs(a.y - b.y) < 0.5).toBe(true);
    }
    // Horizontal return segment must run cleanly in the gutter between row 1 bottom (180) and row 2 top (240)
    const midY = routed!.points[2]!.y;
    expect(midY).toBeGreaterThan(180);
    expect(midY).toBeLessThan(240);
    expect(routed!.pathD).toContain('Q');
  });
});
