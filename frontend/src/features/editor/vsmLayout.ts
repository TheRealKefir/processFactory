import { compareIds, topologicalSort } from '../../engine/graphValidation';

export interface ValueStreamEntity {
  id: string;
}

export interface ValueStreamLink {
  id: string;
  from: string;
  to: string;
}

export interface ValueStreamLayout {
  nodes: Array<{ id: string; column: number; row: number; x: number; y: number }>;
  edges: Array<{ id: string; from: string; to: string; parallelIndex: number; parallelCount: number }>;
  invalidEdgeIds: string[];
  disconnectedEntityIds: string[];
  cyclicEntityIds: string[];
  cycleDependentEntityIds: string[];
  cyclicEdgeIds: string[];
}

/** Compute a stable presentation-only layout; source entities and links are never mutated. */
export function projectValueStreamLayout(
  entities: readonly ValueStreamEntity[],
  links: readonly ValueStreamLink[],
): ValueStreamLayout {
  const entityIds = [...new Set(entities.map(entity => entity.id))].sort(compareIds);
  const entitySet = new Set(entityIds);
  const validLinks = links.filter(link => entitySet.has(link.from) && entitySet.has(link.to))
    .toSorted((left, right) => compareIds(left.id, right.id));
  const invalidEdgeIds = links.filter(link => !entitySet.has(link.from) || !entitySet.has(link.to))
    .map(link => link.id).sort(compareIds);
  const adjacency = new Map(entityIds.map(id => [id, [] as string[]]));
  for (const link of validLinks) {
    adjacency.get(link.from)!.push(link.to);
    adjacency.get(link.to)!.push(link.from);
  }
  const components: string[][] = [];
  const visited = new Set<string>();
  for (const id of entityIds) {
    if (visited.has(id)) continue;
    const component: string[] = [], pending = [id];
    visited.add(id);
    while (pending.length) {
      const current = pending.pop()!;
      component.push(current);
      for (const neighbor of adjacency.get(current)!) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        pending.push(neighbor);
      }
    }
    components.push(component.sort(compareIds));
  }
  const connectedComponents = validLinks.length ? components : [];
  const mainComponent = connectedComponents.toSorted((left, right) => right.length - left.length || compareIds(left[0]!, right[0]!))[0];
  const mainComponentIds = new Set(mainComponent ?? []);
  const disconnectedEntityIds = validLinks.length
    ? entityIds.filter(id => !mainComponentIds.has(id)) : entityIds;
  const order = topologicalSort(entityIds, validLinks);
  const columns = new Map<string, number>();

  for (const id of order.order) {
    const incoming = validLinks.filter(link => link.to === id && columns.has(link.from));
    columns.set(id, incoming.length ? Math.max(...incoming.map(link => columns.get(link.from)!)) + 1 : 0);
  }

  const blockedSet = new Set(order.blockedIds);
  const cyclicComponents = stronglyConnectedComponents(entityIds, validLinks)
    .filter(component => component.length > 1 || validLinks.some(link => link.from === component[0] && link.to === component[0]));
  const cyclicEntityIds = cyclicComponents.flat().sort(compareIds);
  const cyclicSet = new Set(cyclicEntityIds);
  const cyclicComponentByEntity = new Map(cyclicComponents.flatMap((component, index) => component.map(id => [id, index] as const)));
  const cyclicEdgeIds = validLinks.filter(link => cyclicComponentByEntity.has(link.from)
    && cyclicComponentByEntity.get(link.from) === cyclicComponentByEntity.get(link.to))
    .map(link => link.id).sort(compareIds);
  const cycleDependentEntityIds = [...blockedSet].filter(id => !cyclicSet.has(id)).sort(compareIds);
  if (blockedSet.size) {
    const blockedColumn = Math.max(-1, ...columns.values()) + 1;
    blockedSet.forEach(id => columns.set(id, blockedColumn));
  }

  const rowById = new Map<string, number>();
  const maxColumn = Math.max(0, ...columns.values());
  for (let column = 0; column <= maxColumn; column++) {
    [...columns].filter(([, value]) => value === column).map(([id]) => id).sort(compareIds)
      .forEach((id, row) => rowById.set(id, row));
  }

  const parallelGroups = new Map<string, ValueStreamLink[]>();
  for (const link of validLinks) {
    const key = JSON.stringify([link.from, link.to]);
    const group = parallelGroups.get(key) ?? [];
    group.push(link);
    parallelGroups.set(key, group);
  }
  const edgePositions = new Map<string, { parallelIndex: number; parallelCount: number }>();
  for (const group of parallelGroups.values()) {
    group.forEach((link, parallelIndex) => edgePositions.set(link.id, { parallelIndex, parallelCount: group.length }));
  }

  return {
    nodes: entityIds.map(id => {
      const column = columns.get(id) ?? 0, row = rowById.get(id) ?? 0;
      return { id, column, row, x: 80 + column * 320, y: 80 + row * 160 };
    }),
    edges: validLinks.map(link => ({ ...link, ...edgePositions.get(link.id)! })),
    invalidEdgeIds,
    disconnectedEntityIds,
    cyclicEntityIds,
    cycleDependentEntityIds,
    cyclicEdgeIds,
  };
}

/** Iterative Kosaraju traversal identifies only nodes and links inside cyclic SCCs. */
function stronglyConnectedComponents(ids: readonly string[], links: readonly ValueStreamLink[]): string[][] {
  const outgoing = new Map(ids.map(id => [id, [] as string[]]));
  const incoming = new Map(ids.map(id => [id, [] as string[]]));
  for (const link of links) {
    outgoing.get(link.from)!.push(link.to);
    incoming.get(link.to)!.push(link.from);
  }
  for (const neighbors of [...outgoing.values(), ...incoming.values()]) neighbors.sort(compareIds);

  const visited = new Set<string>();
  const finishOrder: string[] = [];
  for (const root of ids) {
    if (visited.has(root)) continue;
    visited.add(root);
    const stack: Array<{ id: string; next: number }> = [{ id: root, next: 0 }];
    while (stack.length) {
      const frame = stack[stack.length - 1]!;
      const neighbors = outgoing.get(frame.id)!;
      if (frame.next < neighbors.length) {
        const next = neighbors[frame.next++]!;
        if (!visited.has(next)) {
          visited.add(next);
          stack.push({ id: next, next: 0 });
        }
      } else {
        finishOrder.push(frame.id);
        stack.pop();
      }
    }
  }

  visited.clear();
  const components: string[][] = [];
  for (const root of finishOrder.toReversed()) {
    if (visited.has(root)) continue;
    const component: string[] = [], pending = [root];
    visited.add(root);
    while (pending.length) {
      const current = pending.pop()!;
      component.push(current);
      for (const previous of incoming.get(current)!) {
        if (visited.has(previous)) continue;
        visited.add(previous);
        pending.push(previous);
      }
    }
    components.push(component.sort(compareIds));
  }
  return components;
}
