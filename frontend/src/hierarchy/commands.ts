import { compareIds } from '../engine/graphValidation';
import type {
  HierarchyCommandResult,
  HierarchyDiagnostic,
  HierarchyIntent,
  HierarchyPlan,
  HierarchySheetInput,
  ProcessContainer,
} from './types';
import { validateHierarchy } from './validation';

const INTENT_FIELDS: Record<HierarchyIntent['kind'], readonly string[]> = {
  create: ['kind', 'id', 'title', 'parentContainerId', 'memberEntityIds'],
  rename: ['kind', 'containerId', 'title'],
  replace_membership: ['kind', 'containerId', 'memberEntityIds'],
  reparent: ['kind', 'containerId', 'parentContainerId'],
  dissolve: ['kind', 'containerId'],
};

function issue(
  diagnostics: HierarchyDiagnostic[], fieldPath: string, messageRu: string,
  code: HierarchyDiagnostic['code'] = 'HIERARCHY_INVALID_STRUCTURE', entityIds: string[] = [],
): void {
  diagnostics.push({ code, fieldPath, messageRu, entityIds });
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && Array.from(value).length <= max;
}

function validateMembers(value: unknown, diagnostics: HierarchyDiagnostic[]): void {
  const path = 'intent.memberEntityIds';
  if (!Array.isArray(value)) {
    issue(diagnostics, path, 'Состав контейнера должен быть массивом идентификаторов.');
    return;
  }
  if (value.length > 6000) {
    issue(diagnostics, path, 'Число непосредственных участников не должно превышать 6000.', 'HIERARCHY_LIMIT_EXCEEDED');
    return;
  }
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const id: unknown = value[index];
    if (!isText(id, 64)) {
      issue(diagnostics, `${path}[${index}]`, 'Идентификатор участника должен содержать от 1 до 64 значимых символов.');
    } else if (seen.has(id)) {
      issue(diagnostics, `${path}[${index}]`, 'Участник повторяется в составе контейнера.', 'HIERARCHY_DUPLICATE_MEMBERSHIP', [id]);
    } else seen.add(id);
  }
}

function validateIntent(value: unknown, diagnostics: HierarchyDiagnostic[]): value is HierarchyIntent {
  if (value === null || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    issue(diagnostics, 'intent', 'Команда иерархии должна быть объектом.');
    return false;
  }
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  if (kind !== 'create' && kind !== 'rename' && kind !== 'replace_membership' && kind !== 'reparent' && kind !== 'dissolve') {
    issue(diagnostics, 'intent.kind', 'Неизвестный вид команды иерархии.');
    return false;
  }
  const fields = INTENT_FIELDS[kind];
  for (const key of Object.keys(raw).sort(compareIds)) {
    if (!fields.includes(key)) issue(diagnostics, `intent.${key}`, 'Поле не входит в формат этой команды.');
  }
  for (const key of fields) {
    if (key === 'kind') continue;
    if (key === 'memberEntityIds') validateMembers(raw[key], diagnostics);
    else if (key !== 'parentContainerId' || raw[key] !== null) {
      const max = key === 'title' ? 200 : 64;
      if (!isText(raw[key], max)) issue(diagnostics, `intent.${key}`, `Поле должно содержать от 1 до ${max} значимых символов.`);
    }
  }
  return diagnostics.length === 0;
}

function validateReferences(
  input: HierarchySheetInput, original: readonly ProcessContainer[], intent: HierarchyIntent, diagnostics: HierarchyDiagnostic[],
): void {
  const byId = new Map(original.map(container => [container.id, container]));
  if (intent.kind === 'create') {
    const sourceIds = new Set([
      ...input.groups.map(group => group.id), ...input.nodes.map(node => node.id),
      ...input.edges.map(edge => edge.id), ...input.stickies.map(sticky => sticky.id), ...byId.keys(),
    ]);
    if (sourceIds.has(intent.id)) {
      issue(diagnostics, 'intent.id', 'Идентификатор уже используется на листе.', 'HIERARCHY_DUPLICATE_ID', [intent.id]);
    }
    if (intent.memberEntityIds.length === 0) {
      issue(diagnostics, 'intent.memberEntityIds', 'Новый контейнер должен быть непустым до каскадного расформирования.',
        'HIERARCHY_EMPTY_CONTAINER', [intent.id]);
    }
  } else if (!byId.has(intent.containerId)) {
    issue(diagnostics, 'intent.containerId', 'Выбранный контейнер не найден.', 'HIERARCHY_DANGLING_REFERENCE', [intent.containerId]);
  }
  if (intent.kind !== 'create' && intent.kind !== 'reparent') return;
  const targetId = intent.kind === 'create' ? intent.id : intent.containerId;
  const parentId = intent.parentContainerId;
  if (parentId === targetId) {
    issue(diagnostics, 'intent.parentContainerId', 'Контейнер не может быть собственным родителем.', 'HIERARCHY_PARENT_CYCLE', [targetId]);
  } else if (parentId !== null && !byId.has(parentId)) {
    issue(diagnostics, 'intent.parentContainerId', 'Родительский контейнер не найден.', 'HIERARCHY_DANGLING_REFERENCE', [parentId]);
  } else if (intent.kind === 'reparent') {
    let ancestor = parentId;
    while (ancestor !== null) {
      if (ancestor === targetId) {
        issue(diagnostics, 'intent.parentContainerId', 'Перемещение создаёт цикл родительских связей.', 'HIERARCHY_PARENT_CYCLE', [targetId, parentId!]);
        break;
      }
      ancestor = byId.get(ancestor)!.parentContainerId;
    }
  }
}

function isNoop(original: readonly ProcessContainer[], intent: HierarchyIntent): boolean {
  if (intent.kind === 'create' || intent.kind === 'dissolve') return false;
  const target = original.find(container => container.id === intent.containerId)!;
  if (intent.kind === 'rename') return target.title === intent.title;
  if (intent.kind === 'reparent') return target.parentContainerId === intent.parentContainerId;
  const members = new Set(intent.memberEntityIds);
  return members.size === target.memberEntityIds.length && target.memberEntityIds.every(id => members.has(id));
}

function replaceMembership(containers: ProcessContainer[], targetId: string, members: readonly string[]): void {
  const selected = new Set(members);
  const target = containers.find(container => container.id === targetId)!;
  const retained = target.memberEntityIds.filter(id => selected.has(id));
  const oldMembers = new Set(target.memberEntityIds);
  target.memberEntityIds = [...retained, ...members.filter(id => !oldMembers.has(id)).sort(compareIds)];
  for (const container of containers) {
    if (container.id !== targetId) container.memberEntityIds = container.memberEntityIds.filter(id => !selected.has(id));
  }
}

function dissolve(containers: ProcessContainer[], id: string): ProcessContainer[] {
  const target = containers.find(container => container.id === id)!;
  if (target.parentContainerId !== null) {
    const parent = containers.find(container => container.id === target.parentContainerId)!;
    parent.memberEntityIds.push(...[...target.memberEntityIds].sort(compareIds));
  }
  for (const container of containers) {
    if (container.parentContainerId === id) container.parentContainerId = target.parentContainerId;
  }
  return containers.filter(container => container.id !== id);
}

function depthsOf(containers: readonly ProcessContainer[]): Map<string, number> {
  const byId = new Map(containers.map(container => [container.id, container]));
  const depths = new Map<string, number>();
  for (const start of containers) {
    const path: string[] = [];
    let current: ProcessContainer | undefined = start;
    while (current && !depths.has(current.id)) {
      path.push(current.id);
      current = current.parentContainerId === null ? undefined : byId.get(current.parentContainerId);
    }
    let depth = current ? depths.get(current.id)! : 0;
    for (const id of path.reverse()) depths.set(id, ++depth);
  }
  return depths;
}

function emptyContainers(containers: readonly ProcessContainer[], depths: ReadonlyMap<string, number>): string[] {
  const counts = new Map(containers.map(container => [container.id, container.memberEntityIds.length]));
  const deepestFirst = [...containers].sort((a, b) => depths.get(b.id)! - depths.get(a.id)! || compareIds(a.id, b.id));
  for (const container of deepestFirst) {
    if (container.parentContainerId !== null) {
      counts.set(container.parentContainerId, counts.get(container.parentContainerId)! + counts.get(container.id)!);
    }
  }
  return deepestFirst.filter(container => counts.get(container.id) === 0).map(container => container.id);
}

function membershipDelta(original: readonly ProcessContainer[], candidate: readonly ProcessContainer[]): HierarchyPlan['membershipDelta'] {
  const owners = (containers: readonly ProcessContainer[]) => new Map(containers.flatMap(container =>
    container.memberEntityIds.map(id => [id, container.id] as const)));
  const before = owners(original), after = owners(candidate);
  return [...new Set([...before.keys(), ...after.keys()])].sort(compareIds).flatMap(entityId => {
    const fromContainerId = before.get(entityId) ?? null, toContainerId = after.get(entityId) ?? null;
    return fromContainerId === toContainerId ? [] : [{ entityId, fromContainerId, toContainerId }];
  });
}

function confirmationDiagnostics(confirmed: unknown, required: readonly string[]): HierarchyDiagnostic[] {
  const diagnostics: HierarchyDiagnostic[] = [];
  if (confirmed === undefined) return diagnostics;
  if (!Array.isArray(confirmed)) {
    issue(diagnostics, 'confirmedDissolveIds', 'Подтверждение расформирования должно быть массивом идентификаторов.');
    return diagnostics;
  }
  if (confirmed.length > 1000) {
    issue(diagnostics, 'confirmedDissolveIds', 'Число подтверждаемых контейнеров не должно превышать 1000.', 'HIERARCHY_LIMIT_EXCEEDED');
    return diagnostics;
  }
  const seen = new Set<string>();
  for (let index = 0; index < confirmed.length; index += 1) {
    const id: unknown = confirmed[index];
    if (typeof id !== 'string') issue(diagnostics, `confirmedDissolveIds[${index}]`, 'Идентификатор подтверждаемого контейнера должен быть строкой.');
    else if (seen.has(id)) issue(diagnostics, `confirmedDissolveIds[${index}]`, 'Идентификатор подтверждения повторяется.', 'HIERARCHY_INVALID_STRUCTURE', [id]);
    else seen.add(id);
  }
  if (diagnostics.length === 0 && (seen.size !== required.length || required.some(id => !seen.has(id)))) {
    issue(diagnostics, 'confirmedDissolveIds', 'Подтвердите точный полный набор расформировываемых контейнеров.',
      'HIERARCHY_INVALID_STRUCTURE', [...required]);
  }
  return diagnostics;
}

/** Prepare a complete hierarchy-only patch; ready is not a durable write or an authorization. */
export function prepareHierarchyCommand(
  input: HierarchySheetInput, intent: HierarchyIntent, confirmedDissolveIds?: readonly string[],
): HierarchyCommandResult {
  const initial = validateHierarchy(input);
  if (!initial.isValid) return { status: 'rejected', reason: 'input', diagnostics: initial.diagnostics };
  const diagnostics: HierarchyDiagnostic[] = [];
  if (!validateIntent(intent, diagnostics)) return { status: 'rejected', reason: 'intent', diagnostics };
  const original = input.hierarchy?.containers ?? [];
  validateReferences(input, original, intent, diagnostics);
  if (diagnostics.length > 0) return { status: 'rejected', reason: 'intent', diagnostics };
  if (isNoop(original, intent)) {
    const confirmation = confirmationDiagnostics(confirmedDissolveIds, []);
    return confirmation.length > 0 ? { status: 'rejected', reason: 'confirmation', diagnostics: confirmation } : { status: 'noop' };
  }

  let candidate = original.map(container => ({ ...container, memberEntityIds: [...container.memberEntityIds] }));
  if (intent.kind === 'create') {
    candidate.push({ id: intent.id, title: intent.title, parentContainerId: intent.parentContainerId, memberEntityIds: [] });
    replaceMembership(candidate, intent.id, intent.memberEntityIds);
  } else if (intent.kind === 'replace_membership') replaceMembership(candidate, intent.containerId, intent.memberEntityIds);
  else if (intent.kind === 'rename') candidate.find(container => container.id === intent.containerId)!.title = intent.title;
  else if (intent.kind === 'reparent') candidate.find(container => container.id === intent.containerId)!.parentContainerId = intent.parentContainerId;
  else candidate = dissolve(candidate, intent.containerId);

  // Reference/cycle guards above ensure this bounded intermediate tree is safe to traverse.
  const depths = depthsOf(candidate);
  const emptyIds = emptyContainers(candidate, depths);
  const dissolveIds = [...emptyIds];
  if (intent.kind === 'dissolve') {
    dissolveIds.push(intent.containerId);
    depths.set(intent.containerId, depthsOf(original).get(intent.containerId)!);
  }
  dissolveIds.sort((a, b) => depths.get(b)! - depths.get(a)! || compareIds(a, b));
  for (const id of emptyIds) candidate = dissolve(candidate, id);

  const hierarchy = candidate.length === 0 ? undefined : { containers: candidate };
  const final = validateHierarchy({ ...input, hierarchy });
  if (!final.isValid) return { status: 'rejected', reason: 'intent', diagnostics: final.diagnostics };
  const confirmation = confirmationDiagnostics(confirmedDissolveIds, dissolveIds);
  if (confirmation.length > 0) return { status: 'rejected', reason: 'confirmation', diagnostics: confirmation };
  const plan: HierarchyPlan = { patch: hierarchy === undefined ? { kind: 'remove' } : { kind: 'set', hierarchy },
    dissolveIds, membershipDelta: membershipDelta(original, candidate) };
  return confirmedDissolveIds === undefined && dissolveIds.length > 0
    ? { status: 'confirmation_required', plan } : { status: 'ready', plan };
}
