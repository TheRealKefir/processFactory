import { describe, expect, it } from 'vitest';
import { projectValueStreamLayout } from './vsmLayout';

describe('projectValueStreamLayout', () => {
  it('places connected entities into deterministic left-to-right columns independent of source order', () => {
    const first = projectValueStreamLayout(
      [{ id: 'finish' }, { id: 'branch-b' }, { id: 'start' }, { id: 'branch-a' }],
      [
        { id: 'to-b', from: 'start', to: 'branch-b' },
        { id: 'to-a', from: 'start', to: 'branch-a' },
      ],
    );
    const second = projectValueStreamLayout(
      [{ id: 'branch-a' }, { id: 'start' }, { id: 'finish' }, { id: 'branch-b' }],
      [
        { id: 'to-a', from: 'start', to: 'branch-a' },
        { id: 'to-b', from: 'start', to: 'branch-b' },
      ],
    );

    expect(first).toEqual(second);
    expect(first.nodes.find(node => node.id === 'start')!.x).toBeLessThan(first.nodes.find(node => node.id === 'branch-a')!.x);
    expect(first.nodes.find(node => node.id === 'branch-a')!.x).toBe(first.nodes.find(node => node.id === 'branch-b')!.x);
  });

  it('keeps every parallel edge by its source edge ID instead of merging endpoints', () => {
    const layout = projectValueStreamLayout(
      [{ id: 'source' }, { id: 'target' }],
      [
        { id: 'edge-b', from: 'source', to: 'target' },
        { id: 'edge-a', from: 'source', to: 'target' },
      ],
    );

    expect(layout.edges).toEqual([
      { id: 'edge-a', from: 'source', to: 'target', parallelIndex: 0, parallelCount: 2 },
      { id: 'edge-b', from: 'source', to: 'target', parallelIndex: 1, parallelCount: 2 },
    ]);
  });

  it('keeps disconnected entities without fabricating connections and drops dangling edges', () => {
    const layout = projectValueStreamLayout(
      [{ id: 'isolated' }, { id: 'source' }, { id: 'target' }],
      [
        { id: 'valid', from: 'source', to: 'target' },
        { id: 'dangling', from: 'missing', to: 'isolated' },
      ],
    );

    expect(layout.edges).toEqual([{ id: 'valid', from: 'source', to: 'target', parallelIndex: 0, parallelCount: 1 }]);
    expect(layout.invalidEdgeIds).toEqual(['dangling']);
    expect(layout.disconnectedEntityIds).toEqual(['isolated']);
  });

  it('reports every entity in a separate connected component', () => {
    const layout = projectValueStreamLayout(
      [{ id: 'main-a' }, { id: 'main-b' }, { id: 'other-a' }, { id: 'other-b' }],
      [
        { id: 'main-edge', from: 'main-a', to: 'main-b' },
        { id: 'other-edge', from: 'other-a', to: 'other-b' },
      ],
    );

    expect(layout.disconnectedEntityIds).toEqual(['other-a', 'other-b']);
  });

  it('keeps cyclic links but places the blocked component on one level without inventing an order', () => {
    const layout = projectValueStreamLayout(
      [{ id: 'a' }, { id: 'b' }, { id: 'downstream' }, { id: 'c' }, { id: 'd' }],
      [
        { id: 'ab', from: 'a', to: 'b' },
        { id: 'ba', from: 'b', to: 'a' },
        { id: 'bd', from: 'b', to: 'downstream' },
        { id: 'cd', from: 'c', to: 'd' },
        { id: 'dc', from: 'd', to: 'c' },
        { id: 'cross-cycle', from: 'c', to: 'a' },
      ],
    );

    const columns = new Map(layout.nodes.map(node => [node.id, node.column]));
    expect(columns.get('a')).toBe(columns.get('b'));
    expect(columns.get('downstream')).toBe(columns.get('a'));
    expect(layout.edges.map(edge => edge.id)).toEqual(['ab', 'ba', 'bd', 'cd', 'cross-cycle', 'dc']);
    expect(layout.cyclicEntityIds).toEqual(['a', 'b', 'c', 'd']);
    expect(layout.cycleDependentEntityIds).toEqual(['downstream']);
    expect(layout.cyclicEdgeIds).toEqual(['ab', 'ba', 'cd', 'dc']);
  });
});
