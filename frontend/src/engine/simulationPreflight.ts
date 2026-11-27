import type { DiagnosticCode, NormalizedGraph, ProcessSheet, ValidationDiagnostic } from '../types/domain';
import { compareIds, reachableIds, topologicalSort } from './graphValidation';
import type { FiniteSimulationOptions, SimulationSettings } from './simulationTypes';
import { validateAndNormalizeSheet } from './validator';

export const MAX_COMPONENTS = 100_000;
export const MAX_EVENTS = 1_000_000;

export function simulationDiagnostic(code: DiagnosticCode, messageRu: string, fieldPath = '',
  entityIds: string[] = [], severity: ValidationDiagnostic['severity'] = 'warning'): ValidationDiagnostic {
  return { code, messageRu, fieldPath, entityIds, severity };
}

/** Unsupported/invalid models never return plausible partial aggregates. */
export class SimulationInputError extends Error {
  constructor(public readonly diagnostics: ValidationDiagnostic[]) {
    super(diagnostics.map((item) => item.messageRu).join(' '));
    this.name = 'SimulationInputError';
  }
}

export function rejectSimulation(message: string, path = '', ids: string[] = [],
  code: DiagnosticCode = 'SIMULATION_INPUT_UNSUPPORTED'): never {
  throw new SimulationInputError([simulationDiagnostic(code, message, path, ids, 'error')]);
}

function finiteNonnegative(value: number | null, path: string): asserts value is number {
  if (value === null || !Number.isFinite(value) || value < 0) rejectSimulation('Требуется конечное неотрицательное время.', path);
}

function discrete(value: unknown, path: string, min = 0): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) {
    rejectSimulation('Для дискретной симуляции требуется безопасное целое количество.', path);
  }
}

function assertUnique(ids: string[], path: string): void {
  if (ids.length > MAX_COMPONENTS) rejectSimulation('Превышен лимит сущностей модели.', path, [], 'SIMULATION_LIMIT_EXCEEDED');
  if ([...ids].some((id) => typeof id !== 'string' || id.length === 0) || new Set(ids).size !== ids.length) {
    rejectSimulation('Идентификаторы должны быть непустыми и уникальными.', path);
  }
}

function verifyGraph(graph: NormalizedGraph): void {
  assertUnique([...graph.stations.map((s) => s.id), ...graph.edges.map((e) => e.id)], 'graph');
  const stations = new Map(graph.stations.map((station) => [station.id, station]));
  assertUnique(graph.sourceIds, 'graph.sourceIds');
  assertUnique(graph.outputIds, 'graph.outputIds');
  const sameIds = (left: string[], right: string[]) => {
    const sorted = [...right].sort(compareIds);
    return left.length === right.length && [...left].sort(compareIds).every((id, i) => id === sorted[i]);
  };
  if (graph.sourceIds.length === 0 || graph.outputIds.length === 0
    || !sameIds(graph.sourceIds, graph.stations.filter((s) => s.kind === 'warehouse').map((s) => s.id))
    || !sameIds(graph.outputIds, graph.stations.filter((s) => s.kind === 'output').map((s) => s.id))) {
    rejectSimulation('Нужны корректные источники и узлы выпуска.', 'graph');
  }
  for (const station of graph.stations) {
    if (station.kind === 'ref' || station.kind === 'step') rejectSimulation('Навигация и вложенные шаги не являются станциями DES.', 'graph.stations', [station.id]);
    if (station.kind === 'warehouse' || station.kind === 'output') continue;
    finiteNonnegative(station.elapsedCycleSec ?? station.durationSec, 'graph.stations.durationSec');
    discrete(station.staff, 'graph.stations.staff', 1);
    if (!['serial', 'parallel_independent', 'parallel_split'].includes(station.executionMode)) rejectSimulation('Неизвестный режим исполнения.');
  }
  for (const edge of graph.edges) {
    const from = stations.get(edge.from), to = stations.get(edge.to);
    if (!from || !to || from.kind === 'output' || to.kind === 'warehouse') rejectSimulation('Недопустимое направление связи DES.', 'graph.edges', [edge.id]);
    finiteNonnegative(edge.transportTimeSec, 'graph.edges.transportTimeSec');
    discrete(edge.batchSize, 'graph.edges.batchSize', 1);
    if (edge.bufferCapacity !== null) discrete(edge.bufferCapacity, 'graph.edges.bufferCapacity', 1);
  }
  const topology = topologicalSort([...stations.keys()], graph.edges);
  assertUnique(graph.topologicalOrder, 'graph.topologicalOrder');
  const rank = new Map(graph.topologicalOrder.map((id, index) => [id, index]));
  if (topology.blockedIds.length || !sameIds(graph.topologicalOrder, [...stations.keys()])
    || graph.edges.some((edge) => rank.get(edge.from)! >= rank.get(edge.to)!)) rejectSimulation('Требуется полная топологическая последовательность DAG.', 'graph.topologicalOrder');
  const reached = reachableIds(graph.sourceIds, graph.edges);
  const finishable = reachableIds(graph.outputIds, graph.edges, true);
  if (graph.stations.some((s) => !reached.has(s.id) || !finishable.has(s.id))) rejectSimulation('Все станции должны находиться на пути источник → выпуск.', 'graph');
}

function verifyCorrespondence(graph: NormalizedGraph, sheet: ProcessSheet): ValidationDiagnostic[] {
  const normalized = validateAndNormalizeSheet(sheet);
  if (normalized.errors.length > 0) throw new SimulationInputError(normalized.errors);
  const canonical = normalized.normalizedGraph;
  const stationKey = (s: NormalizedGraph['stations'][number]) => [s.id, s.kind, s.staff, s.executionMode, s.durationSec, s.elapsedCycleSec];
  const edgeKey = (e: NormalizedGraph['edges'][number]) => [e.id, e.from, e.to, e.transportTimeSec, e.batchSize, e.bufferCapacity, e.requiresSharedLogist];
  const keys = <T extends { id: string }>(items: T[], project: (item: T) => unknown) => JSON.stringify([...items].sort((a, b) => compareIds(a.id, b.id)).map(project));
  if (keys(canonical.stations, stationKey) !== keys(graph.stations, stationKey)
    || keys(canonical.edges, edgeKey) !== keys(graph.edges, edgeKey)) rejectSimulation('Граф не соответствует исходному листу.', 'graph');
  return normalized.diagnostics.filter((d) => d.severity !== 'error');
}

function verifyPeople(graph: NormalizedGraph, sheet: ProcessSheet): void {
  const entities = new Map([...sheet.nodes, ...sheet.groups].map((entity) => [entity.id, entity]));
  const staffIds = new Set<string>();
  for (const station of graph.stations) {
    if (station.kind === 'warehouse' || station.kind === 'output') continue;
    const entity = entities.get(station.id)!;
    if (station.executionMode === 'parallel_split'
      && !(typeof entity.elapsedCycleSec === 'number' && entity.elapsedCycleSec > 0)) rejectSimulation('Совместная операция требует явного elapsedCycleSec.', 'elapsedCycleSec', [station.id]);
    if (entity.assignedStaffIds === undefined) continue;
    assertUnique(entity.assignedStaffIds, 'assignedStaffIds');
    if (entity.assignedStaffIds.length !== station.staff) rejectSimulation('Число ID операторов должно совпадать со staff.', 'assignedStaffIds', [station.id]);
    for (const id of entity.assignedStaffIds) {
      if (staffIds.has(id)) rejectSimulation('Совмещение оператора между станциями пока не поддержано.', 'assignedStaffIds', [station.id]);
      staffIds.add(id);
    }
  }
}

function verifyQuality(sheet: ProcessSheet): void {
  const { defectSequence, reworkSequence } = sheet.shiftConfig;
  for (const sequence of [defectSequence, reworkSequence]) {
    if (sequence === undefined) continue;
    if (!Array.isArray(sequence)) rejectSimulation('Последовательность качества должна содержать boolean.', 'shiftConfig');
    if (sequence.length > MAX_EVENTS) rejectSimulation('Превышен лимит последовательности качества.', 'shiftConfig', [], 'SIMULATION_LIMIT_EXCEEDED');
    for (let index = 0; index < sequence.length; index++) {
      if (!Object.hasOwn(sequence, index) || typeof sequence[index] !== 'boolean') rejectSimulation('Последовательность качества должна содержать boolean без пропусков.', 'shiftConfig');
    }
  }
  if (defectSequence?.some((defect, i) => defect && reworkSequence?.[i])) rejectSimulation('Изделие не может одновременно быть браком и доработкой.', 'shiftConfig');
}

/** Validates the normalized graph and the supported finite-material model. */
export function prepareSimulation(graph: NormalizedGraph, sheet: ProcessSheet,
  options: Partial<FiniteSimulationOptions> = {}): SimulationSettings {
  verifyGraph(graph);
  const diagnostics = verifyCorrespondence(graph, sheet);
  verifyPeople(graph, sheet);
  verifyQuality(sheet);
  const horizonSec = options.horizonSec ?? sheet.shiftConfig.durationMin * 60;
  if (!Number.isFinite(horizonSec) || horizonSec <= 0) rejectSimulation('Горизонт должен быть положительным конечным временем.', 'horizonSec');
  const sourceUnits = new Map<string, number>();
  const sourceNodes = new Map(sheet.nodes.map((node) => [node.id, node]));
  if (options.sourceUnitsById && Object.keys(options.sourceUnitsById).some((id) => !graph.sourceIds.includes(id))) rejectSimulation('Подача задана для неизвестного склада.', 'sourceUnitsById');
  for (const id of [...graph.sourceIds].sort(compareIds)) {
    const quantity = options.sourceUnitsById
      ? Object.hasOwn(options.sourceUnitsById, id) ? options.sourceUnitsById[id] : undefined
      : sourceNodes.get(id)?.stockQty;
    discrete(quantity, `sourceUnitsById.${id}`);
    sourceUnits.set(id, quantity);
  }
  const edges = new Map(graph.edges.map((edge) => [edge.id, edge]));
  const initialWip = new Map<string, number>();
  for (const [id, quantity] of Object.entries(sheet.shiftConfig.initialWipByEdge ?? {}).sort(([a], [b]) => compareIds(a, b))) {
    const edge = edges.get(id);
    if (!edge) rejectSimulation('Начальный НЗП ссылается на отсутствующее расчётное ребро.', 'shiftConfig.initialWipByEdge', [id]);
    discrete(quantity, `shiftConfig.initialWipByEdge.${id}`);
    if (edge.bufferCapacity !== null && quantity > edge.bufferCapacity) rejectSimulation('Начальный НЗП превышает ёмкость буфера.', 'shiftConfig.initialWipByEdge', [id]);
    initialWip.set(id, quantity);
  }
  const quantity = [...sourceUnits.values(), ...initialWip.values()].reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(quantity) || quantity > MAX_COMPONENTS) rejectSimulation('Превышен лимит создаваемых компонентов.', '', [], 'SIMULATION_LIMIT_EXCEEDED');
  const logistCapacity = graph.edges.some((edge) => edge.requiresSharedLogist) ? Math.max(1, sheet.finance.logistCount) : sheet.finance.logistCount;
  discrete(logistCapacity, 'finance.logistCount');
  const people = graph.stations.reduce((sum, s) => sum + (s.kind === 'warehouse' || s.kind === 'output' ? 0 : s.staff), logistCapacity + sheet.finance.otkCount);
  if (!Number.isSafeInteger(people) || people > MAX_COMPONENTS || !Number.isFinite(horizonSec * (people + MAX_COMPONENTS))) rejectSimulation('Превышен числовой или ресурсный предел симуляции.', '', [], 'SIMULATION_LIMIT_EXCEEDED');
  diagnostics.push(simulationDiagnostic('PROVISIONAL_SIMULATION_POLICY', 'Предварительная модель: конечная подача в t=0, полные партии, AND-комплектация и время НЗП только с начала смены.'));
  if ([...initialWip.values()].some((qty) => qty > 0)) diagnostics.push(simulationDiagnostic('PROVISIONAL_SIMULATION_POLICY', 'Возраст начального НЗП до начала смены неизвестен.', 'shiftConfig.initialWipByEdge'));
  if (!sheet.shiftConfig.defectSequence && sheet.shiftConfig.qualityYieldPct > 0 && sheet.shiftConfig.qualityYieldPct < 100) diagnostics.push(simulationDiagnostic('PROVISIONAL_QUALITY_APPROXIMATION', 'Качество распределено детерминированным накопителем.', 'shiftConfig.qualityYieldPct'));
  if (sheet.shiftConfig.defectUnits || sheet.shiftConfig.reworkUnits) diagnostics.push(simulationDiagnostic('PROVISIONAL_SIMULATION_POLICY', 'Ручные скаляры брака и доработок не задают хронологию DES.', 'shiftConfig'));
  return { graph, sourceUnits, initialWip, horizonSec, logistCapacity, diagnostics };
}
