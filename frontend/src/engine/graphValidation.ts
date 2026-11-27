/** Stable code-unit ordering, independent of the host's locale. */
export function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

export interface GraphLink { from: string; to: string }

/** Kahn traversal; callers diagnose missing endpoints separately. */
export function topologicalSort(
  ids: readonly string[],
  links: readonly GraphLink[],
  compare: (left: string, right: string) => number = compareIds,
): { order: string[]; blockedIds: string[] } {
  const indegree = new Map(ids.map((id) => [id, 0]));
  const outgoing = new Map(ids.map((id) => [id, [] as string[]]));
  for (const { from, to } of links) {
    if (!indegree.has(from) || !indegree.has(to)) continue;
    indegree.set(to, indegree.get(to)! + 1);
    outgoing.get(from)!.push(to);
  }
  const ready = ids.filter((id) => indegree.get(id) === 0).sort(compare);
  const order: string[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    order.push(id);
    for (const next of outgoing.get(id)!) {
      const count = indegree.get(next)! - 1;
      indegree.set(next, count);
      if (count === 0) { ready.push(next); ready.sort(compare); }
    }
  }
  return { order, blockedIds: ids.filter((id) => indegree.get(id)! > 0).sort(compare) };
}

/** Iterative traversal also handles cycles without overflowing the call stack. */
export function reachableIds(starts: readonly string[], links: readonly GraphLink[], reverse = false): Set<string> {
  const adjacent = new Map<string, string[]>();
  for (const edge of links) {
    const from = reverse ? edge.to : edge.from;
    const to = reverse ? edge.from : edge.to;
    const neighbors = adjacent.get(from) ?? [];
    neighbors.push(to);
    adjacent.set(from, neighbors);
  }
  const seen = new Set<string>();
  const pending = [...starts];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    pending.push(...(adjacent.get(id) ?? []));
  }
  return seen;
}
