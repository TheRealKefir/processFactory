import type {
  MovedStepRecord, OptimizationProposal, OptimizationProposalKind, OptimizationSnapshotSummary,
  ProcessNode, ProcessSheet, SheetAnalysisResult, WorkstationGroup,
} from '../types/domain';
import { analyzeSheet } from './analysis';
import { compareIds } from './graphValidation';

function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => copy(item)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])) as T;
  }
  return value;
}

function summary(analysis: SheetAnalysisResult): OptimizationSnapshotSummary {
  return { effectiveValidOutput: analysis.effectiveValidOutput,
    criticalPathLowerBoundSec: analysis.criticalPathLowerBoundSec, simulatedVppSec: analysis.simulatedVppSec,
    bottleneckStationId: analysis.bottleneck.stationId, bottleneckTitle: analysis.bottleneck.title,
    bottleneckLoadPct: analysis.bottleneck.loadPct,
    stationCount: analysis.stationMetrics.length, unitCostRub: analysis.finance.unitCostRub,
    profitRub: analysis.finance.profitRub };
}

const difference = (after: number | null, before: number | null): number | null =>
  after === null || before === null ? null : after - before;

function proposal(kind: OptimizationProposalKind, sheet: ProcessSheet, before: SheetAnalysisResult,
  candidate: ProcessSheet, movedSteps: MovedStepRecord[], eligible: boolean,
  preconditionsRu: string[], warningsRu: string[]): OptimizationProposal {
  const evaluated = analyzeSheet(candidate);
  const applicable = eligible && before.isValid && evaluated.isValid
    && before.simulation !== null && evaluated.simulation !== null;
  const proposedSheet = applicable ? candidate : copy(sheet);
  const after = applicable ? summary(evaluated) : summary(before);
  const original = summary(before);
  return { id: kind, kind,
    titleRu: kind === 'pei_batch_1' ? 'Поток единичных изделий' : 'Балансировка соседних рабочих мест',
    descriptionRu: kind === 'pei_batch_1'
      ? 'Изменить передаточную партию на одну единицу и пересчитать тот же конечный поток.'
      : 'Перенести граничный шаг перегруженного стола с сохранением последовательности процесса.',
    applicable, preconditionsRu,
    warningsRu: [...warningsRu, ...(applicable ? [] : ['Применимого безопасного варианта с доступным прогнозом нет.'])],
    movedSteps: applicable ? movedSteps : [], before: original, after,
    delta: { outputDelta: difference(after.effectiveValidOutput, original.effectiveValidOutput),
      criticalPathDeltaSec: difference(after.criticalPathLowerBoundSec, original.criticalPathLowerBoundSec),
      vppDeltaSec: difference(after.simulatedVppSec, original.simulatedVppSec),
      bottleneckLoadDeltaPct: difference(after.bottleneckLoadPct, original.bottleneckLoadPct),
      unitCostDeltaRub: difference(after.unitCostRub, original.unitCostRub),
      profitDeltaRub: after.profitRub - original.profitRub }, proposedSheet };
}

function stepsOf(sheet: ProcessSheet, groupId: string): ProcessNode[] {
  return sheet.nodes.filter((node) => node.kind === 'step' && node.stationGroupId === groupId)
    .sort((a, b) => (a.stepNo ?? 0) - (b.stepNo ?? 0) || compareIds(a.id, b.id));
}

function simpleGroup(sheet: ProcessSheet, group: WorkstationGroup): boolean {
  const steps = stepsOf(sheet, group.id);
  const ids = new Set(steps.map((step) => step.id));
  return !group.locked && group.kind !== 'otk'
    && (group.executionMode === 'serial' || (group.executionMode === undefined && group.staff === 1))
    && group.elapsedCycleSec == null && (group.cycleTimeSource === undefined || group.cycleTimeSource === 'steps_sum')
    && steps.length > 0 && steps.every((step) => !step.locked && step.dependsOnStepIds === undefined
      && step.elapsedCycleSec == null && (step.cycleTimeSource === undefined || step.cycleTimeSource === 'steps_sum')
      && (step.executionMode === undefined || step.executionMode === 'serial'))
    && !sheet.edges.some((edge) => ids.has(edge.from) || ids.has(edge.to));
}

function compatible(step: ProcessNode, recipients: ProcessNode[]): boolean {
  // Absence of a special requirement means none is declared. A declared requirement
  // needs evidence on a recipient step; the schema has no separate capability ledger.
  return (['tooling', 'requiredSkill', 'qualityCriterion'] as const).every((key) => {
    return !step[key]?.trim() || recipients.some((recipient) => recipient[key] === step[key]);
  });
}

interface Candidate {
  sheet: ProcessSheet;
  moved: MovedStepRecord[];
  load: number;
  vpp: number | null;
}

function comparePerformance(left: Pick<Candidate, 'load' | 'vpp'>, right: Pick<Candidate, 'load' | 'vpp'>): number {
  if (left.load !== right.load) return left.load < right.load ? -1 : 1;
  if (left.vpp === right.vpp) return 0;
  if (left.vpp === null) return 1;
  if (right.vpp === null) return -1;
  return left.vpp < right.vpp ? -1 : 1;
}

function compareCandidates(left: Candidate, right: Candidate): number {
  const performance = comparePerformance(left, right);
  if (performance !== 0) return performance;
  const a = left.moved[0]!, b = right.moved[0]!;
  // A move is identified by its step and endpoints, independently of edge labels
  // or the order of arrays in the serialized document.
  return compareIds(a.stepId, b.stepId) || compareIds(a.fromStationId, b.fromStationId)
    || compareIds(a.toStationId, b.toStationId);
}

function rebalance(sheet: ProcessSheet, before: SheetAnalysisResult): { sheet: ProcessSheet; moved: MovedStepRecord[] } {
  const unchanged = () => ({ sheet: copy(sheet), moved: [] });
  const source = sheet.groups.find((group) => group.id === before.bottleneck.stationId);
  if (!source || before.taktStatus !== 'OVER_TAKT' || !simpleGroup(sheet, source)) return unchanged();
  const sourceSteps = stepsOf(sheet, source.id);
  if (sourceSteps.length < 2) return unchanged();
  const graph = before.normalizedGraph;
  const originalMax = before.bottleneck.loadPct;
  if (originalMax === null) return unchanged();
  let best: Candidate | null = null;
  const baseline = { load: originalMax, vpp: before.simulatedVppSec };
  const connected = graph.edges.filter((edge) => edge.from === source.id || edge.to === source.id)
    .sort((a, b) => compareIds(a.id, b.id));
  for (const edge of connected) {
    const downstream = edge.from === source.id;
    const from = edge.from, to = edge.to;
    // An exclusive boundary avoids moving work across forks, merges or alternate routes.
    if (graph.edges.filter((item) => item.from === from).length !== 1
      || graph.edges.filter((item) => item.to === to).length !== 1) continue;
    const destination = sheet.groups.find((group) => group.id === (downstream ? to : from));
    if (!destination || !simpleGroup(sheet, destination)) continue;
    const destinationSteps = stepsOf(sheet, destination.id);
    const moved = sourceSteps[downstream ? sourceSteps.length - 1 : 0]!;
    if (!compatible(moved, destinationSteps)) continue;
    const candidate = copy(sheet);
    const movedCopy = candidate.nodes.find((node) => node.id === moved.id)!;
    movedCopy.stationGroupId = destination.id;
    const remaining = sourceSteps.filter((step) => step.id !== moved.id).map((step) => step.id);
    const receiving = downstream ? [moved.id, ...destinationSteps.map((step) => step.id)]
      : [...destinationSteps.map((step) => step.id), moved.id];
    for (const ids of [remaining, receiving]) ids.forEach((id, index) => { candidate.nodes.find((node) => node.id === id)!.stepNo = index + 1; });
    const result = analyzeSheet(candidate);
    const load = result.bottleneck.loadPct;
    if (!result.isValid || !result.simulation || load === null) continue;
    const evaluated: Candidate = { sheet: candidate, load, vpp: result.simulatedVppSec,
      moved: [{ stepId: moved.id, stepTitle: moved.title,
      fromStationId: source.id, fromStationCode: source.code, toStationId: destination.id,
      toStationCode: destination.code, durationSec: moved.timeValue! * (moved.timeUnit === 'мин' ? 60 : 1) }] };
    if (comparePerformance(evaluated, baseline) < 0 && (!best || compareCandidates(evaluated, best) < 0)) best = evaluated;
  }
  return best ?? unchanged();
}

/** Returns evaluated, provisional alternatives; unsupported moves stay explicitly unavailable. */
export function proposeOptimizations(sheet: ProcessSheet): OptimizationProposal[] {
  const before = analyzeSheet(sheet);
  const pei = copy(sheet);
  const materialBatches = new Set(before.normalizedGraph.edges.filter((edge) => edge.batchSize > 1).map((edge) => edge.id));
  const hasBatch = materialBatches.size > 0;
  for (const edge of pei.edges) if (materialBatches.has(edge.id)) edge.batchSize = 1;
  const balanced = rebalance(sheet, before);
  return [proposal('pei_batch_1', sheet, before, pei, [], hasBatch,
    ['Передача единичного изделия технологически допустима; конечная подача задана явно.'],
    ['Предварительно: транспортные времена и ресурсы сохранены. Подтвердите возможность каждой передачи без партии.']),
  proposal('rebalance_bottleneck', sheet, before, balanced.sheet, balanced.moved, balanced.moved.length > 0,
    ['Подтверждены секунды; шаги последовательны, столы и шаги не заблокированы, требования навыков, инструмента и контроля качества совместимы.'],
    ['Предварительно: перенос меняет распределение шагов, но не назначение персонала. Сравните прогноз и фактический процесс.'])];
}

/** Creates an isolated variant only from a currently applicable evaluated proposal. */
export function applyOptimizationProposal(sheet: ProcessSheet, proposalId: string, newSheetId: string,
  newSheetName: string): ProcessSheet {
  if (!newSheetId.trim() || !newSheetName.trim() || newSheetId === sheet.id) throw new Error('Нужны новое имя и отдельный идентификатор листа.');
  const selected = proposeOptimizations(sheet).find((item) => item.id === proposalId);
  if (!selected?.applicable) throw new Error('Безопасное предложение оптимизации недоступно. Проверьте данные и предусловия.');
  const result = copy(selected.proposedSheet);
  result.id = newSheetId; result.name = newSheetName;
  result.nodes = result.nodes.map((node) => node.refSheetId === sheet.id ? { ...node, refSheetId: newSheetId } : node);
  return result;
}
