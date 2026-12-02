import type {
  HierarchyDiagnostic,
  HierarchyDiagnosticCode,
  HierarchySheetInput,
  HierarchyValidationResult,
  ProcessContainer,
} from './types';

const MAX_CONTAINERS = 1000;
const MAX_DEPTH = 32;
const MAX_MEMBERS = 6000;
const MAX_BYTES = 2_000_000;
const CONTAINER_FIELDS = new Set(['id', 'title', 'parentContainerId', 'memberEntityIds']);
const PRODUCTION_KINDS = new Set(['workstation', 'machine', 'assembly', 'otk', 'operation']);

function diagnostic(
  diagnostics: HierarchyDiagnostic[],
  code: HierarchyDiagnosticCode,
  fieldPath: string,
  messageRu: string,
  entityIds: string[] = [],
): void {
  diagnostics.push({ code, fieldPath, messageRu, entityIds });
}

function result(diagnostics: HierarchyDiagnostic[]): HierarchyValidationResult {
  return { isValid: diagnostics.length === 0, diagnostics };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isStringWithin(value: unknown, max: number): value is string {
  if (typeof value !== 'string' || value.trim().length === 0) return false;
  // Match Unicode character limits, rather than counting surrogate pairs twice.
  return Array.from(value).length <= max;
}

function rejectExtraFields(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  path: string,
  diagnostics: HierarchyDiagnostic[],
): void {
  for (const key of Object.keys(record).sort()) {
    if (!allowed.has(key)) {
      diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', `${path}.${key}`,
        'Поле не входит в формат иерархии.');
    }
  }
}

function parseContainers(raw: unknown[], diagnostics: HierarchyDiagnostic[]): ProcessContainer[] {
  const containers: ProcessContainer[] = [];
  let memberCount = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const value: unknown = raw[index];
    const path = `hierarchy.containers[${index}]`;
    if (!isRecord(value)) {
      diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', path, 'Контейнер должен быть объектом.');
      continue;
    }
    rejectExtraFields(value, CONTAINER_FIELDS, path, diagnostics);
    const { id, title, parentContainerId, memberEntityIds } = value;
    if (!isStringWithin(id, 64)) {
      diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', `${path}.id`,
        'Идентификатор контейнера должен содержать от 1 до 64 символов.');
    }
    if (!isStringWithin(title, 200)) {
      diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', `${path}.title`,
        'Название контейнера должно содержать от 1 до 200 символов.');
    }
    if (parentContainerId !== null && !isStringWithin(parentContainerId, 64)) {
      diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', `${path}.parentContainerId`,
        'Родитель должен быть идентификатором контейнера или null.');
    }
    if (!Array.isArray(memberEntityIds)) {
      diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', `${path}.memberEntityIds`,
        'Состав контейнера должен быть массивом идентификаторов.');
      continue;
    }
    memberCount += memberEntityIds.length;
    if (memberCount > MAX_MEMBERS) {
      diagnostic(diagnostics, 'HIERARCHY_LIMIT_EXCEEDED', 'hierarchy.containers',
        `Суммарное число непосредственных участников не должно превышать ${MAX_MEMBERS}.`);
      return containers;
    }
    const members: string[] = [];
    for (let memberIndex = 0; memberIndex < memberEntityIds.length; memberIndex += 1) {
      const member: unknown = memberEntityIds[memberIndex];
      if (isStringWithin(member, 64)) members.push(member);
      else diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', `${path}.memberEntityIds[${memberIndex}]`,
        'Идентификатор участника должен содержать от 1 до 64 символов.');
    }
    if (isStringWithin(id, 64) && isStringWithin(title, 200)
      && (parentContainerId === null || isStringWithin(parentContainerId, 64))) {
      containers.push({ id, title, parentContainerId, memberEntityIds: members });
    }
  }
  return containers;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (const character of value) {
    const point = character.codePointAt(0)!;
    bytes += point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4;
  }
  return bytes;
}

function validateReferences(
  input: HierarchySheetInput,
  containers: ProcessContainer[],
  diagnostics: HierarchyDiagnostic[],
): void {
  // Read only source identity/kind; production parameters and DAG validity belong to the engine.
  const sourceIds = new Set([
    ...input.groups.map(group => group.id), ...input.nodes.map(node => node.id),
    ...input.edges.map(edge => edge.id), ...input.stickies.map(sticky => sticky.id),
  ]);
  const eligibleIds = new Set([
    ...input.groups.map(group => group.id),
    ...input.nodes.filter(node => PRODUCTION_KINDS.has(node.kind)).map(node => node.id),
  ]);
  const containerIds = new Set<string>();
  containers.forEach((container, index) => {
    if (sourceIds.has(container.id) || containerIds.has(container.id)) {
      diagnostic(diagnostics, 'HIERARCHY_DUPLICATE_ID', `hierarchy.containers[${index}].id`,
        'Идентификатор контейнера уже используется на листе.', [container.id]);
    }
    containerIds.add(container.id);
  });
  if (diagnostics.length > 0) return;

  const assigned = new Set<string>();
  containers.forEach((container, index) => {
    const path = `hierarchy.containers[${index}]`;
    if (container.parentContainerId !== null && !containerIds.has(container.parentContainerId)) {
      diagnostic(diagnostics, 'HIERARCHY_DANGLING_REFERENCE', `${path}.parentContainerId`,
        'Родительский контейнер не найден.', [container.id, container.parentContainerId]);
    }
    container.memberEntityIds.forEach((id, memberIndex) => {
      const memberPath = `${path}.memberEntityIds[${memberIndex}]`;
      if (!eligibleIds.has(id)) {
        const known = sourceIds.has(id) || containerIds.has(id);
        diagnostic(diagnostics, known ? 'HIERARCHY_INVALID_STRUCTURE' : 'HIERARCHY_DANGLING_REFERENCE',
          memberPath, known ? 'Этот вид сущности не может входить в состав контейнера.' : 'Участник контейнера не найден.',
          [container.id, id]);
      } else if (assigned.has(id)) {
        diagnostic(diagnostics, 'HIERARCHY_DUPLICATE_MEMBERSHIP', memberPath,
          'Сущность может входить непосредственно только в один контейнер.', [container.id, id]);
      }
      assigned.add(id);
    });
  });
}

function validateTree(containers: ProcessContainer[], diagnostics: HierarchyDiagnostic[]): void {
  const byId = new Map(containers.map((container, index) => [container.id, { container, index }]));
  const completed = new Set<string>();
  const parentFirst: ProcessContainer[] = [];
  for (const start of containers) {
    const path: ProcessContainer[] = [];
    const positions = new Map<string, number>();
    let current: ProcessContainer | undefined = start;
    while (current && !completed.has(current.id)) {
      const cycleStart = positions.get(current.id);
      if (cycleStart !== undefined) {
        const cycle = path.slice(cycleStart).sort((a, b) => byId.get(a.id)!.index - byId.get(b.id)!.index);
        diagnostic(diagnostics, 'HIERARCHY_PARENT_CYCLE',
          `hierarchy.containers[${byId.get(cycle[0]!.id)!.index}].parentContainerId`,
          'Родительские связи контейнеров образуют цикл.', cycle.map(container => container.id));
        break;
      }
      positions.set(current.id, path.length);
      path.push(current);
      current = current.parentContainerId === null ? undefined : byId.get(current.parentContainerId)!.container;
    }
    for (const container of path.reverse()) {
      completed.add(container.id);
      parentFirst.push(container);
    }
  }
  // Emptiness/depth have no valid tree interpretation when a parent cycle exists.
  if (diagnostics.length > 0) return;

  const depths = new Map<string, number>();
  const descendantCounts = new Map(containers.map(container => [container.id, container.memberEntityIds.length]));
  for (const container of parentFirst) {
    const depth = container.parentContainerId === null ? 1 : depths.get(container.parentContainerId)! + 1;
    depths.set(container.id, depth);
    if (depth > MAX_DEPTH) {
      diagnostic(diagnostics, 'HIERARCHY_LIMIT_EXCEEDED',
        `hierarchy.containers[${byId.get(container.id)!.index}].parentContainerId`,
        `Глубина иерархии не должна превышать ${MAX_DEPTH} контейнера.`, [container.id]);
    }
  }
  for (const container of parentFirst.reverse()) {
    if (container.parentContainerId !== null) {
      descendantCounts.set(container.parentContainerId,
        descendantCounts.get(container.parentContainerId)! + descendantCounts.get(container.id)!);
    }
  }
  containers.forEach((container, index) => {
    if (descendantCounts.get(container.id) === 0) {
      diagnostic(diagnostics, 'HIERARCHY_EMPTY_CONTAINER', `hierarchy.containers[${index}]`,
        'Контейнер должен содержать производственную сущность непосредственно или через потомков.', [container.id]);
    }
  });
}

/** Validate detached hierarchy data without mutating or normalizing the sheet. */
export function validateHierarchy(input: HierarchySheetInput): HierarchyValidationResult {
  const diagnostics: HierarchyDiagnostic[] = [];
  const hierarchy: unknown = input.hierarchy;
  if (hierarchy === undefined) return result(diagnostics);
  if (!isRecord(hierarchy)) {
    diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy', 'Иерархия должна быть объектом.');
    return result(diagnostics);
  }
  rejectExtraFields(hierarchy, new Set(['containers']), 'hierarchy', diagnostics);
  if (!Array.isArray(hierarchy.containers)) {
    diagnostic(diagnostics, 'HIERARCHY_INVALID_STRUCTURE', 'hierarchy.containers',
      'Иерархия должна содержать массив контейнеров.');
    return result(diagnostics);
  }
  if (hierarchy.containers.length === 0) {
    diagnostic(diagnostics, 'HIERARCHY_EMPTY_CONTAINER', 'hierarchy.containers',
      'Явная иерархия должна содержать хотя бы один контейнер.');
    return result(diagnostics);
  }
  if (hierarchy.containers.length > MAX_CONTAINERS) {
    diagnostic(diagnostics, 'HIERARCHY_LIMIT_EXCEEDED', 'hierarchy.containers',
      `Число контейнеров не должно превышать ${MAX_CONTAINERS}.`);
    return result(diagnostics);
  }
  const containers = parseContainers(hierarchy.containers, diagnostics);
  if (diagnostics.length > 0) return result(diagnostics);
  // A necessary section bound only; persistence still checks the complete document's JSON size.
  if (utf8Length(JSON.stringify({ containers })) > MAX_BYTES) {
    diagnostic(diagnostics, 'HIERARCHY_LIMIT_EXCEEDED', 'hierarchy',
      'Размер секции иерархии превышает допустимый размер документа 2 МБ.');
    return result(diagnostics);
  }
  validateReferences(input, containers, diagnostics);
  if (diagnostics.length === 0) validateTree(containers, diagnostics);
  return result(diagnostics);
}
