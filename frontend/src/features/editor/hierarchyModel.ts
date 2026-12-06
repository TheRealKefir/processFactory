import type { ProcessEdge, ProcessSheet } from '../../types/domain';
import { projectHierarchy } from '../../hierarchy/projection';
import type { HierarchyFocus, BoundaryPort, HierarchyEndpoint } from '../../hierarchy/types';

export interface HierarchyCrumb { id: string; title: string; focus: HierarchyFocus }
export type HierarchyObject = (ProcessSheet['nodes'][number] | (Omit<ProcessSheet['groups'][number], 'kind'> & { kind: 'group' }) | {
  id: string; kind: 'container'; title: string; x: number; y: number; memberCount: number;
});
export interface HierarchyPort extends BoundaryPort { x: number; y: number; label: string }
export interface HierarchyView {
  projection: ReturnType<typeof projectHierarchy>;
  objects: HierarchyObject[];
  ports: HierarchyPort[];
  links: Array<{ edge: ProcessEdge; ax: number; ay: number; bx: number; by: number }>;
  flows: Array<{ edge: ProcessEdge; direction: string; binding: string }>;
}

/** Complete paths are presentation only; no persisted parent or member is inferred. */
export function hierarchyPath(sheet: ProcessSheet, focus: HierarchyFocus): HierarchyCrumb[] {
  const root: HierarchyCrumb = { id: sheet.id, title: sheet.name, focus: { kind: 'sheet' } };
  const containers = new Map(sheet.hierarchy?.containers.map(c => [c.id, c]) ?? []);
  const group = focus.kind === 'group' ? sheet.groups.find(g => g.id === focus.groupId) : undefined;
  let id = focus.kind === 'container' ? focus.containerId : group ? sheet.hierarchy?.containers.find(c => c.memberEntityIds.includes(group.id))?.id : undefined;
  const path: HierarchyCrumb[] = [], seen = new Set<string>();
  while (id && !seen.has(id)) {
    seen.add(id); const container = containers.get(id); if (!container) break;
    path.unshift({ id, title: container.title, focus: { kind: 'container', containerId: id } });
    id = container.parentContainerId ?? undefined;
  }
  if (group) path.push({ id: group.id, title: `${group.code} · ${group.title}`, focus: { kind: 'group', groupId: group.id } });
  return [root, ...path];
}

/** Retain a surviving target after reparent; removal alone permits ancestor fallback. */
export function recoverHierarchyFocus(sheet: ProcessSheet, focus: HierarchyFocus, ancestors: string[] = []) {
  const exists = focus.kind === 'sheet' || (focus.kind === 'container'
    ? sheet.hierarchy?.containers.some(c => c.id === focus.containerId) : sheet.groups.some(g => g.id === focus.groupId));
  if (exists) return { focus, recovered: false };
  const parent = [...ancestors].reverse().find(id => sheet.hierarchy?.containers.some(c => c.id === id));
  return { focus: parent ? { kind: 'container', containerId: parent } as HierarchyFocus : { kind: 'sheet' } as HierarchyFocus, recovered: true };
}

/** Adapt the authoritative cut to compact blocks and per-edge named port geometry. */
export function buildHierarchyView(sheet: ProcessSheet, focus: HierarchyFocus): HierarchyView {
  const projection = projectHierarchy(sheet, focus);
  const containers = sheet.hierarchy?.containers ?? [];
  const physical = [...sheet.groups.map(g => ({ ...g, kind: 'group' as const })), ...sheet.nodes];
  const leaves = (id: string): string[] => {
    const c = containers.find(c => c.id === id);
    return c ? [...c.memberEntityIds, ...containers.filter(child => child.parentContainerId === id).flatMap(child => leaves(child.id))] : [];
  };
  const objects: HierarchyObject[] = projection.entities.map(item => {
    if (item.kind !== 'container') return physical.find(n => n.id === item.id)!;
    const members = leaves(item.id), positions = physical.filter(n => members.includes(n.id));
    const container = containers.find(c => c.id === item.id)!;
    return { id: item.id, title: container.title, kind: 'container' as const,
      x: positions.length ? Math.min(...positions.map(n => n.x)) : 100, y: positions.length ? Math.min(...positions.map(n => n.y)) : 100, memberCount: new Set(members).size };
  });
  // Shift compact wrappers only. Nonconvex membership must never be drawn as an enclosing frame.
  const occupied: HierarchyObject[] = objects.filter(o => o.kind !== 'container');
  for (const object of objects.filter(o => o.kind === 'container')) {
    while (occupied.some(other => object.x < other.x + 260 && object.x + 260 > other.x && object.y < other.y + 120 && object.y + 120 > other.y)) object.y += 140;
    occupied.push(object);
  }
  const minX = Math.min(100, ...objects.map(o => o.x)), minY = Math.min(100, ...objects.map(o => o.y));
  const maxX = Math.max(400, ...objects.map(o => o.x + 260));
  const ports: HierarchyPort[] = projection.ports.map((port, index, all) => {
    const owner = objects.find(o => o.id === port.ownerId);
    const siblings = all.filter(p => p.ownerId === port.ownerId && p.direction === port.direction);
    const lane = siblings.findIndex(p => p.id === port.id);
    const title = containers.find(c => c.id === port.ownerId)?.title ?? sheet.groups.find(g => g.id === port.ownerId)?.title ?? port.ownerId;
    return { ...port, x: owner ? owner.x + (port.direction === 'out' ? (sheet.groups.find(g => g.id === owner.id)?.w ?? 240) : 0)
      : port.direction === 'in' ? minX - 100 : maxX + 100,
      y: owner ? owner.y + 30 + lane * 24 : minY - 60 - index * 28,
      label: `${title} · ${port.direction === 'in' ? 'Вход' : 'Выход'} · ${port.edgeId}` };
  });
  const point = (endpoint: HierarchyEndpoint, direction: 'in' | 'out') => {
    if (endpoint.kind === 'port') return ports.find(p => p.id === endpoint.portId)!;
    const object = objects.find(o => o.id === endpoint.entityId)!;
    return { x: object.x + (direction === 'out' ? (sheet.groups.find(g => g.id === object.id)?.w ?? 180) : 0), y: object.y + 40 };
  };
  const links = projection.materialLinks.map(link => { const a = point(link.from, 'out'), b = point(link.to, 'in');
    return { edge: sheet.edges.find(e => e.id === link.edgeId)!, ax: a.x, ay: a.y, bx: b.x, by: b.y }; });
  const visible = new Set(projection.edgeCoverage.filter(c => c.visibility === 'visible').map(c => c.edgeId));
  const effectiveFocus = projection.focus;
  const focusOwner = effectiveFocus.kind === 'container' ? effectiveFocus.containerId : effectiveFocus.kind === 'group' ? effectiveFocus.groupId : null;
  const flows = sheet.edges.filter(e => visible.has(e.id) || (projection.edgeCoverage.some(c => c.edgeId === e.id && c.visibility === 'navigation') && objects.some(o => o.id === e.from || o.id === e.to)))
    .map(edge => {
      const boundary = ports.find(p => p.ownerId === focusOwner && p.edgeId === edge.id);
      return { edge, direction: boundary ? boundary.direction === 'in' ? 'Вход' : 'Выход' : 'На уровне',
        binding: projection.edgeCoverage.find(c => c.edgeId === edge.id)?.visibility === 'navigation' ? 'Навигация' : effectiveFocus.kind === 'group' ? 'Действие-получатель/отправитель не задано' : 'Переход между производственными объектами' };
    });
  return { projection, objects, ports, links, flows };
}
