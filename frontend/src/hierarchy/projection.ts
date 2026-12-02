import { compareIds } from '../engine/graphValidation';
import type { ProcessEdge } from '../types/domain';
import type {
  BoundaryPort,
  HierarchyDiagnostic,
  HierarchyEndpoint,
  HierarchyFocus,
  HierarchyProjection,
  HierarchySheetInput,
  ProcessContainer,
} from './types';
import { validateHierarchy } from './validation';

interface BoundaryOwner {
  ownerKind: BoundaryPort['ownerKind'];
  ownerId: string;
}

interface HierarchyIndex {
  containers: readonly ProcessContainer[];
  leaves: Map<string, Set<string>>;
  assigned: Set<string>;
}

interface ProjectionScope {
  entities: HierarchyProjection['entities'];
  collapsedByLeaf: Map<string, string>;
  leaves: ReadonlySet<string> | null;
  boundary: BoundaryOwner | null;
}

function indexHierarchy(containers: readonly ProcessContainer[]): HierarchyIndex {
  const byId = new Map(containers.map(container => [container.id, container]));
  const leaves = new Map(containers.map(container => [container.id, new Set<string>()]));
  const assigned = new Set<string>();
  for (const container of containers) {
    container.memberEntityIds.forEach(id => assigned.add(id));
    let ancestor: ProcessContainer | undefined = container;
    // Only a validated, bounded tree reaches this traversal.
    while (ancestor) {
      const descendants = leaves.get(ancestor.id)!;
      container.memberEntityIds.forEach(id => descendants.add(id));
      ancestor = ancestor.parentContainerId === null ? undefined : byId.get(ancestor.parentContainerId);
    }
  }
  return { containers, leaves, assigned };
}

function resolveFocus(
  input: HierarchySheetInput,
  requested: HierarchyFocus,
  index: HierarchyIndex,
  diagnostics: HierarchyDiagnostic[],
): HierarchyFocus {
  const raw: unknown = requested;
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw) && 'kind' in raw) {
    if (raw.kind === 'sheet') return { kind: 'sheet' };
    for (const kind of ['container', 'group'] as const) {
      const key = kind === 'container' ? 'containerId' : 'groupId';
      if (raw.kind !== kind || !(key in raw)) continue;
      const id: unknown = (raw as Record<string, unknown>)[key];
      if (typeof id !== 'string' || id.trim().length === 0) break;
      const exists = kind === 'container'
        ? index.leaves.has(id) : input.groups.some(group => group.id === id);
      if (exists) return kind === 'container' ? { kind, containerId: id } : { kind, groupId: id };
      diagnostics.push({ code: 'HIERARCHY_DANGLING_REFERENCE', fieldPath: `focus.${key}`,
        messageRu: kind === 'container' ? 'Выбранный контейнер не найден.' : 'Выбранное рабочее место не найдено.', entityIds: [id] });
      return { kind: 'sheet' };
    }
  }
  diagnostics.push({ code: 'HIERARCHY_INVALID_STRUCTURE', fieldPath: 'focus',
    messageRu: 'Некорректный формат выбранного уровня иерархии.', entityIds: [] });
  return { kind: 'sheet' };
}

function createScope(input: HierarchySheetInput, focus: HierarchyFocus, index: HierarchyIndex): ProjectionScope {
  if (focus.kind === 'group') {
    return { entities: input.nodes.filter(node => node.kind === 'step' && node.stationGroupId === focus.groupId)
      .map(node => ({ id: node.id, kind: 'step' })), collapsedByLeaf: new Map(), leaves: new Set([focus.groupId]),
    boundary: { ownerKind: 'group', ownerId: focus.groupId } };
  }
  const parentId = focus.kind === 'sheet' ? null : focus.containerId;
  const children = index.containers.filter(container => container.parentContainerId === parentId);
  const collapsedByLeaf = new Map<string, string>();
  for (const child of children) {
    for (const leaf of index.leaves.get(child.id)!) collapsedByLeaf.set(leaf, child.id);
  }
  const memberIds = focus.kind === 'sheet'
    ? [...input.groups.map(group => group.id), ...input.nodes.filter(node => node.kind !== 'step').map(node => node.id)]
      .filter(id => !index.assigned.has(id))
    : index.containers.find(container => container.id === focus.containerId)!.memberEntityIds;
  return {
    entities: [...children.map(child => ({ id: child.id, kind: 'container' as const })),
      ...memberIds.map(id => ({ id, kind: 'entity' as const }))],
    collapsedByLeaf,
    leaves: focus.kind === 'sheet' ? null : index.leaves.get(focus.containerId)!,
    boundary: focus.kind === 'sheet' ? null : { ownerKind: 'container', ownerId: focus.containerId },
  };
}

function addPort(
  ports: Map<string, BoundaryPort>, owner: BoundaryOwner, direction: BoundaryPort['direction'], edgeId: string,
): HierarchyEndpoint {
  const id = `hport:${JSON.stringify([owner.ownerKind, owner.ownerId, direction, edgeId])}`;
  ports.set(id, { id, ...owner, direction, edgeId });
  return { kind: 'port', portId: id };
}

function projectEndpoint(
  id: string, role: 'from' | 'to', inside: boolean, edgeId: string,
  scope: ProjectionScope, ports: Map<string, BoundaryPort>,
): HierarchyEndpoint {
  if (!inside) return addPort(ports, scope.boundary!, role === 'from' ? 'in' : 'out', edgeId);
  const collapsed = scope.collapsedByLeaf.get(id);
  return collapsed === undefined ? { kind: 'entity', entityId: id }
    : addPort(ports, { ownerKind: 'container', ownerId: collapsed }, role === 'from' ? 'out' : 'in', edgeId);
}

function validateEndpoints(
  edge: Readonly<ProcessEdge>, index: number, sourceKinds: ReadonlyMap<string, string>, diagnostics: HierarchyDiagnostic[],
): boolean {
  let valid = true;
  for (const role of ['from', 'to'] as const) {
    const kind = sourceKinds.get(edge[role]);
    if (kind !== undefined && kind !== 'step') continue;
    valid = false;
    diagnostics.push({ code: kind === undefined ? 'HIERARCHY_DANGLING_REFERENCE' : 'HIERARCHY_INVALID_STRUCTURE',
      fieldPath: `edges[${index}].${role}`, entityIds: [edge.id, edge[role]],
      messageRu: kind === undefined ? 'Конец связи не найден на листе.' : 'Материальная связь не может указывать на вложенное действие.' });
  }
  return valid;
}

function projectMaterialEdges(
  input: HierarchySheetInput, focus: HierarchyFocus, scope: ProjectionScope, projection: HierarchyProjection,
): void {
  const sourceKinds = new Map<string, string>([
    ...input.groups.map(group => [group.id, 'group'] as const), ...input.nodes.map(node => [node.id, node.kind] as const),
  ]);
  const ports = new Map<string, BoundaryPort>();
  const edges = input.edges.map((edge, index) => ({ edge, index })).sort((a, b) => compareIds(a.edge.id, b.edge.id));
  for (const { edge, index } of edges) {
    let visibility: HierarchyProjection['edgeCoverage'][number]['visibility'];
    if (!validateEndpoints(edge, index, sourceKinds, projection.diagnostics)) visibility = 'invalid';
    else if (sourceKinds.get(edge.from) === 'ref' || sourceKinds.get(edge.to) === 'ref') visibility = 'navigation';
    else {
      const fromInside = scope.leaves === null || scope.leaves.has(edge.from);
      const toInside = scope.leaves === null || scope.leaves.has(edge.to);
      const collapsedFrom = scope.collapsedByLeaf.get(edge.from);
      const sameCollapsedBlock = collapsedFrom !== undefined && collapsedFrom === scope.collapsedByLeaf.get(edge.to);
      if (!fromInside && !toInside) visibility = 'outside';
      else if (fromInside && toInside && (sameCollapsedBlock || focus.kind === 'group')) visibility = 'internal';
      else {
        visibility = 'visible';
        if (focus.kind === 'group') {
          // The cut has no known action binding; do not fabricate a material link to a step.
          addPort(ports, scope.boundary!, fromInside ? 'out' : 'in', edge.id);
        } else {
          projection.materialLinks.push({ edgeId: edge.id,
            from: projectEndpoint(edge.from, 'from', fromInside, edge.id, scope, ports),
            to: projectEndpoint(edge.to, 'to', toInside, edge.id, scope, ports) });
        }
      }
    }
    projection.edgeCoverage.push({ edgeId: edge.id, visibility });
  }
  projection.ports = [...ports.values()].sort((a, b) => compareIds(a.id, b.id));
}

function projectStepDependencies(input: HierarchySheetInput, groupId: string, projection: HierarchyProjection): void {
  const ordered = input.nodes.map((node, index) => ({ node, index }))
    .filter(({ node }) => node.kind === 'step' && node.stationGroupId === groupId)
    .sort((a, b) => (a.node.stepNo ?? Infinity) - (b.node.stepNo ?? Infinity) || compareIds(a.node.id, b.node.id));
  const localIds = new Set(ordered.map(({ node }) => node.id));
  const links = new Map<string, HierarchyProjection['stepDependencies'][number]>();
  for (const [position, { node, index }] of ordered.entries()) {
    // Keep the engine's local rule: omission inherits the preceding step, explicit [] starts a branch.
    const previous = ordered[position - 1];
    const declared: unknown = node.dependsOnStepIds;
    const fieldPath = `nodes[${index}].dependsOnStepIds`;
    if (declared != null && !Array.isArray(declared)) {
      projection.diagnostics.push({ code: 'HIERARCHY_INVALID_STRUCTURE', fieldPath,
        messageRu: 'Зависимости действия должны быть массивом идентификаторов.', entityIds: [node.id, groupId] });
      continue;
    }
    const dependencies: readonly unknown[] = declared ?? (previous ? [previous.node.id] : []);
    const source = declared == null ? 'implicit' : 'explicit';
    for (const [dependencyIndex, fromStepId] of dependencies.entries()) {
      if (typeof fromStepId !== 'string') {
        projection.diagnostics.push({ code: 'HIERARCHY_INVALID_STRUCTURE',
          fieldPath: `${fieldPath}[${dependencyIndex}]`, messageRu: 'Идентификатор зависимости действия должен быть строкой.',
          entityIds: [node.id, groupId] });
        continue;
      }
      if (!localIds.has(fromStepId)) {
        projection.diagnostics.push({ code: 'HIERARCHY_DANGLING_REFERENCE',
          messageRu: 'Зависимость должна ссылаться на действие внутри того же рабочего места.',
          fieldPath: `${fieldPath}[${dependencyIndex}]`, entityIds: [node.id, fromStepId, groupId] });
        continue;
      }
      const id = `hdep:${JSON.stringify([groupId, fromStepId, node.id])}`;
      links.set(id, { id, fromStepId, toStepId: node.id, source });
    }
  }
  projection.stepDependencies = [...links.values()].sort((a, b) => compareIds(a.id, b.id));
}

/** Derive a view of original flows; no document, production graph or action binding is rewritten. */
export function projectHierarchy(input: HierarchySheetInput, requestedFocus: HierarchyFocus): HierarchyProjection {
  const validation = validateHierarchy(input);
  const diagnostics = [...validation.diagnostics];
  const index = indexHierarchy(validation.isValid ? input.hierarchy?.containers ?? [] : []);
  const focus: HierarchyFocus = validation.isValid ? resolveFocus(input, requestedFocus, index, diagnostics) : { kind: 'sheet' };
  const scope = createScope(input, focus, index);
  const projection: HierarchyProjection = { isValid: false, focus,
    entities: scope.entities.sort((a, b) => compareIds(a.id, b.id)),
    ports: [], materialLinks: [], stepDependencies: [], edgeCoverage: [], diagnostics };
  projectMaterialEdges(input, focus, scope, projection);
  if (focus.kind === 'group') projectStepDependencies(input, focus.groupId, projection);
  projection.isValid = diagnostics.length === 0;
  return projection;
}
