import type {
  ExecutionMode, NormalizedEdge, NormalizedGraph, NormalizedStation,
  ProcessNode, ProcessSheet, ValidationDiagnostic, WorkstationGroup,
} from '../types/domain';
import { compareIds, reachableIds, topologicalSort } from './graphValidation';
import { kopecks, rubles, safeNumber } from './money';
import { ValidationContext, validateSheetValues } from './validationValues';

export interface SheetValidationResult {
  isValid: boolean;
  diagnostics: ValidationDiagnostic[];
  errors: ValidationDiagnostic[];
  warnings: ValidationDiagnostic[];
  normalizedGraph: NormalizedGraph;
}

interface NormalizedNodeInput {
  node: ProcessNode;
  duration: number | null;
  elapsed: number | null;
  overhead: bigint | null;
  index: number;
}

function isPassive(node: ProcessNode): boolean {
  return node.kind === 'warehouse' || node.kind === 'output' || node.kind === 'ref';
}

function executionMode(entity: ProcessNode | WorkstationGroup): ExecutionMode {
  return entity.executionMode ?? (entity.staff > 1 ? 'parallel_independent' : 'serial');
}

function validateCycleSource(entity: ProcessNode | WorkstationGroup, elapsed: number | null, path: string, context: ValidationContext): void {
  if ((entity.executionMode === 'parallel_split' || entity.cycleTimeSource === 'measured_elapsed'
    || entity.cycleTimeSource === 'parallel_split_confirmed') && elapsed === null) {
    context.add('MISSING_TIME_VALUE', 'Для совместной работы или замера требуется явно заданное положительное время цикла.', `${path}.elapsedCycleSec`, [entity.id]);
  }
}

function validateUniqueIds(sheet: ProcessSheet, context: ValidationContext): void {
  const seen = new Set<string>();
  for (const key of ['groups', 'nodes', 'edges'] as const) {
    for (const [index, entity] of sheet[key].entries()) {
      if (seen.has(entity.id)) context.add('DUPLICATE_ENTITY_ID', 'Идентификатор уже используется другой сущностью схемы.', `${key}[${index}].id`, [entity.id]);
      seen.add(entity.id);
    }
  }
}

function checkedMoney(
  calculate: () => bigint,
  path: string,
  ids: string[],
  context: ValidationContext,
): bigint | null {
  try {
    const value = calculate();
    safeNumber(value, path);
    return value;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    context.add('NEGATIVE_VALUE', error.message, path, ids);
    return null;
  }
}

function normalizeNodes(sheet: ProcessSheet, context: ValidationContext): NormalizedNodeInput[] {
  return sheet.nodes.map((node, index) => {
    const path = `nodes[${index}]`;
    const ids = [node.id];
    context.number(node.staff, `${path}.staff`, ids, { min: isPassive(node) ? 0 : 1, integer: true, code: 'INVALID_STAFF_COUNT' });
    const overheadPath = `${path}.overheadRub`;
    const overhead = checkedMoney(() => kopecks(node.overheadRub, overheadPath), overheadPath, ids, context);
    for (const key of ['stockQty', 'capacityQty', 'unitPriceRub', 'targetRatePerShift'] as const) {
      if (node[key] !== undefined) context.number(node[key], `${path}.${key}`, ids);
    }
    const duration = context.time(node.timeValue, node.timeUnit, path, ids, isPassive(node));
    const elapsed = context.elapsed(node.elapsedCycleSec, `${path}.elapsedCycleSec`, ids);
    if (!isPassive(node)) validateCycleSource(node, elapsed, path, context);
    return { node, duration, elapsed, overhead, index };
  });
}

function standaloneStation({ node, duration, elapsed, overhead }: NormalizedNodeInput): NormalizedStation {
  return {
    id: node.id, kind: node.kind, title: node.title, code: node.title,
    isGroup: false, isOtk: node.kind === 'otk', locked: node.locked, staff: node.staff,
    executionMode: executionMode(node), durationSec: duration, elapsedCycleSec: elapsed ?? duration,
    cycleTimeSource: node.cycleTimeSource ?? 'steps_sum', stepIds: [],
    overheadRub: overhead === null ? 0 : rubles(overhead, `nodes.${node.id}.overheadRub`),
    tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0,
  };
}

function longestStepPath(
  order: NormalizedNodeInput[],
  dependencies: Map<string, string[]>,
  durationOf: (child: NormalizedNodeInput) => number | null,
  path: string,
  groupId: string,
  context: ValidationContext,
): number | null {
  if (order.some((child) => durationOf(child) === null)) return null;
  const finishes = new Map<string, number>();
  for (const child of order) {
    const start = dependencies.get(child.node.id)!.reduce((max, id) => Math.max(max, finishes.get(id)!), 0);
    finishes.set(child.node.id, start + durationOf(child)!);
  }
  const duration = Math.max(0, ...finishes.values());
  return context.number(duration, path, [groupId]) ? duration : null;
}

function groupSteps(
  group: WorkstationGroup,
  children: NormalizedNodeInput[],
  groupPath: string,
  context: ValidationContext,
): { order: NormalizedNodeInput[]; duration: number | null; elapsed: number | null } {
  const seenNumbers = new Set<number>();
  const byId = new Map(children.map((child) => [child.node.id, child]));
  const ordered = [...children].sort((left, right) => (left.node.stepNo ?? Infinity) - (right.node.stepNo ?? Infinity) || compareIds(left.node.id, right.node.id));
  const dependencies = new Map<string, string[]>();
  const links: Array<{ from: string; to: string }> = [];
  let invalidDependency = false;
  for (const [position, child] of ordered.entries()) {
    const { node, index } = child;
    const path = `nodes[${index}]`;
    const validNo = context.number(node.stepNo, `${path}.stepNo`, [node.id, group.id], { min: 1, integer: true, code: 'DUPLICATE_STEP_NO' });
    if (validNo && seenNumbers.has(node.stepNo!)) context.add('DUPLICATE_STEP_NO', 'Номер шага повторяется внутри рабочего места.', `${path}.stepNo`, [node.id, group.id]);
    if (validNo) seenNumbers.add(node.stepNo!);
    // An omitted field preserves step-number sequencing; an explicit [] starts a parallel branch.
    const predecessor = ordered[position - 1];
    const effectiveDependencies = node.dependsOnStepIds ?? (predecessor ? [predecessor.node.id] : []);
    dependencies.set(node.id, effectiveDependencies);
    for (const [dependencyIndex, id] of effectiveDependencies.entries()) {
      if (!byId.has(id)) {
        invalidDependency = true;
        context.add('DANGLING_EDGE_REF', 'Зависимость должна ссылаться на шаг внутри того же рабочего места.', `${path}.dependsOnStepIds[${dependencyIndex}]`, [node.id, id, group.id]);
      } else links.push({ from: id, to: node.id });
    }
  }
  const path = `${groupPath}.elapsedCycleSec`;
  const rank = new Map(ordered.map((child, index) => [child.node.id, index]));
  const topology = topologicalSort(children.map((child) => child.node.id), links, (a, b) => rank.get(a)! - rank.get(b)! || compareIds(a, b));
  if (topology.blockedIds.length > 0) {
    const cycleStep = byId.get(topology.blockedIds[0]!)!;
    context.add('CYCLE_DETECTED', 'Обнаружен цикл в зависимостях шагов рабочего места.', `nodes[${cycleStep.index}].dependsOnStepIds`, [group.id, ...topology.blockedIds]);
    return { order: ordered, duration: null, elapsed: null };
  }
  const order = topology.order.map((id) => byId.get(id)!);
  if (invalidDependency) return { order, duration: null, elapsed: null };
  const duration = longestStepPath(order, dependencies, (child) => child.duration, path, group.id, context);
  return {
    order, duration,
    elapsed: children.some((child) => child.elapsed !== null)
      ? longestStepPath(order, dependencies, (child) => child.elapsed ?? child.duration, path, group.id, context)
      : duration,
  };
}

function normalizeGroups(sheet: ProcessSheet, nodes: NormalizedNodeInput[], context: ValidationContext): NormalizedStation[] {
  const groupIds = new Set(sheet.groups.map((group) => group.id));
  for (const { node, index } of nodes) {
    if (node.kind === 'step' && !groupIds.has(node.stationGroupId ?? '')) {
      context.add('ORPHAN_STEP_GROUP', 'Укажите существующее рабочее место для вложенного шага.', `nodes[${index}].stationGroupId`, [node.id, ...(node.stationGroupId ? [node.stationGroupId] : [])]);
    }
  }
  return sheet.groups.map((group, index) => {
    const path = `groups[${index}]`;
    const ids = [group.id];
    context.number(group.staff, `${path}.staff`, ids, { min: 1, integer: true, code: 'INVALID_STAFF_COUNT' });
    for (const key of ['tableCostRub', 'equipmentCostRub', 'areaSqm'] as const) context.number(group[key], `${path}.${key}`, ids);
    const children = nodes.filter(({ node }) => node.kind === 'step' && node.stationGroupId === group.id);
    const explicitElapsed = context.elapsed(group.elapsedCycleSec, `${path}.elapsedCycleSec`, ids);
    validateCycleSource(group, explicitElapsed, path, context);
    const steps = groupSteps(group, children, path, context);
    if (children.length === 0 && explicitElapsed === null) context.add('MISSING_TIME_VALUE', 'Добавьте шаги с длительностью или укажите явное время цикла рабочего места.', `${path}.elapsedCycleSec`, ids);
    const duration = children.length === 0 ? null : steps.duration;
    const elapsed = children.length === 0 ? null : steps.elapsed;
    const measuredChildren = explicitElapsed === null ? children.filter((child) => child.elapsed !== null && child.node.cycleTimeSource === 'measured_elapsed') : [];
    for (const child of measuredChildren) {
      context.add('PROVISIONAL_ELAPSED_CYCLE_TIME', 'При расчёте цикла рабочего места использован заданный замер времени дочернего шага.', `nodes[${child.index}].elapsedCycleSec`, [child.node.id, group.id], 'warning');
    }
    // Each source rate is already rounded to integer kopecks. Grouping must not change costs.
    const overheadPath = `${path}.overheadRub`;
    const overhead = children.some((child) => child.overhead === null) ? null
      : checkedMoney(() => children.reduce((total, child) => total + child.overhead!, 0n), overheadPath, ids, context);
    return {
      id: group.id, kind: group.kind, title: group.title, code: group.code,
      isGroup: true, isOtk: group.kind === 'otk', locked: group.locked, staff: group.staff,
      executionMode: executionMode(group), durationSec: duration, elapsedCycleSec: explicitElapsed ?? elapsed,
      cycleTimeSource: measuredChildren.length > 0 ? 'measured_elapsed' : group.cycleTimeSource ?? 'steps_sum',
      stepIds: steps.order.map((child) => child.node.id),
      overheadRub: overhead === null ? 0 : rubles(overhead, overheadPath),
      tableCostRub: group.tableCostRub, equipmentCostRub: group.equipmentCostRub, areaSqm: group.areaSqm,
    };
  });
}

function normalizeEdges(sheet: ProcessSheet, stations: NormalizedStation[], refs: Set<string>, context: ValidationContext): NormalizedEdge[] {
  const stationIds = new Set(stations.map((station) => station.id));
  const edges: NormalizedEdge[] = [];
  for (const [index, edge] of sheet.edges.entries()) {
    const path = `edges[${index}]`;
    const ids = [edge.id];
    // A navigation link has no calculation semantics, including time/batch semantics.
    if (refs.has(edge.from) || refs.has(edge.to)) continue;
    context.number(edge.batchSize, `${path}.batchSize`, ids, { min: 1, integer: true, code: 'INVALID_BATCH_SIZE' });
    context.number(edge.costRub, `${path}.costRub`, ids);
    if (edge.bufferCapacity !== undefined && edge.bufferCapacity !== null) context.number(edge.bufferCapacity, `${path}.bufferCapacity`, ids);
    const duration = context.time(edge.timeValue, edge.timeUnit, path, ids);
    if (edge.from === edge.to) context.add('SELF_LOOP_EDGE', 'Связь не может возвращаться в ту же сущность.', `${path}.to`, [edge.id, edge.from]);
    let validEndpoints = true;
    for (const key of ['from', 'to'] as const) {
      if (!stationIds.has(edge[key])) {
        validEndpoints = false;
        context.add('DANGLING_EDGE_REF', 'Связь должна указывать на существующее рабочее место или самостоятельный узел, а не на вложенный шаг.', `${path}.${key}`, [edge.id, edge[key]]);
      }
    }
    if (!validEndpoints) continue;
    edges.push({
      id: edge.id, from: edge.from, to: edge.to, method: edge.method, transportTimeSec: duration,
      batchSize: edge.batchSize, bufferCapacity: edge.bufferCapacity ?? null,
      requiresSharedLogist: edge.method === 'Тележка' && sheet.shiftConfig.singleSharedLogist,
      costRub: edge.costRub,
    });
  }
  return edges.sort((left, right) => compareIds(left.id, right.id));
}

function validateConnectivity(sheet: ProcessSheet, graph: NormalizedGraph, context: ValidationContext): void {
  if (graph.sourceIds.length === 0) context.add('MISSING_SOURCE_NODE', 'Добавьте источник потока — склад.', 'nodes');
  if (graph.outputIds.length === 0) context.add('MISSING_OUTPUT_NODE', 'Добавьте узел выпуска продукции.', 'nodes');
  const fromSource = reachableIds(graph.sourceIds, graph.edges);
  const toOutput = reachableIds(graph.outputIds, graph.edges, true);
  const paths = new Map([
    ...sheet.groups.map((group, index) => [group.id, `groups[${index}]`] as const),
    ...sheet.nodes.map((node, index) => [node.id, `nodes[${index}]`] as const),
  ]);
  for (const station of graph.stations) {
    if (station.kind === 'warehouse' || station.kind === 'output') continue;
    const path = paths.get(station.id)!;
    if (!fromSource.has(station.id)) context.add('UNREACHABLE_FROM_SOURCE', 'Рабочее место недостижимо от источника потока.', path, [station.id]);
    if (!toOutput.has(station.id)) context.add('NO_PATH_TO_OUTPUT', 'От рабочего места нет пути к выпуску продукции.', path, [station.id]);
  }
  // Source/output-only diagrams still need an actual route between those endpoints.
  for (const id of graph.outputIds) {
    if (!fromSource.has(id)) context.add('UNREACHABLE_FROM_SOURCE', 'Узел выпуска недостижим от источника потока.', paths.get(id)!, [id]);
  }
  for (const id of graph.sourceIds) {
    if (!toOutput.has(id)) context.add('NO_PATH_TO_OUTPUT', 'От источника потока нет пути к выпуску продукции.', paths.get(id)!, [id]);
  }
}

/** Validates both graph levels and returns a deterministic seconds-based calculation graph. */
export function validateAndNormalizeSheet(sheet: ProcessSheet): SheetValidationResult {
  const context = new ValidationContext();
  validateUniqueIds(sheet, context);
  validateSheetValues(sheet, context);
  const nodes = normalizeNodes(sheet, context);
  const stations = [
    ...normalizeGroups(sheet, nodes, context),
    ...nodes.filter(({ node }) => node.kind !== 'step' && node.kind !== 'ref').map(standaloneStation),
  ].sort((left, right) => compareIds(left.id, right.id));
  const refs = new Set(nodes.filter(({ node }) => node.kind === 'ref').map(({ node }) => node.id));
  for (const { node, index } of nodes) {
    if (node.kind === 'ref') context.add('REF_NODE_EXCLUDED_FROM_DAG', 'Ссылка на другой лист служит для навигации и исключена из расчётного потока.', `nodes[${index}]`, [node.id], 'info');
  }
  const graph: NormalizedGraph = {
    stations, edges: normalizeEdges(sheet, stations, refs, context),
    sourceIds: stations.filter((station) => station.kind === 'warehouse').map((station) => station.id),
    outputIds: stations.filter((station) => station.kind === 'output').map((station) => station.id),
    excludedRefNodeIds: [...refs].sort(compareIds), topologicalOrder: [],
  };
  const topology = topologicalSort(stations.map((station) => station.id), graph.edges);
  if (topology.blockedIds.length > 0) context.add('CYCLE_DETECTED', 'Обнаружен цикл в производственном потоке.', 'edges', topology.blockedIds);
  validateConnectivity(sheet, graph, context);
  const errors = context.diagnostics.filter((diagnostic) => diagnostic.severity === 'error');
  // An empty order is the fail-closed signal to graph-only consumers, including CP.
  if (errors.length === 0) graph.topologicalOrder = topology.order;
  return {
    isValid: errors.length === 0, diagnostics: context.diagnostics, errors,
    warnings: context.diagnostics.filter((diagnostic) => diagnostic.severity === 'warning'),
    normalizedGraph: graph,
  };
}
