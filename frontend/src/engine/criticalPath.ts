import type { NormalizedGraph, ValidationDiagnostic } from '../types/domain';
import { compareIds, reachableIds } from './graphValidation';
import { ValidationContext } from './validationValues';

export interface CriticalPathResult {
  criticalPathLowerBoundSec: number | null;
  criticalPathStationIds: string[];
  diagnostics: ValidationDiagnostic[];
}

function validateGraph(graph: NormalizedGraph, context: ValidationContext): Map<string, number> {
  const durations = new Map<string, number>();
  const ranks = new Map(graph.topologicalOrder.map((id, index) => [id, index]));
  const ids = new Set(graph.stations.map((station) => station.id));
  if (ids.size === 0 || ids.size !== graph.stations.length || ranks.size !== ids.size
    || graph.topologicalOrder.length !== ids.size || [...ids].some((id) => !ranks.has(id))) {
    context.add('CYCLE_DETECTED', 'Для нижней оценки требуется валидный граф с полным топологическим порядком.', 'topologicalOrder');
  }
  if (graph.sourceIds.length === 0) context.add('MISSING_SOURCE_NODE', 'В расчётном графе отсутствует источник.', 'sourceIds');
  if (graph.outputIds.length === 0) context.add('MISSING_OUTPUT_NODE', 'В расчётном графе отсутствует выпуск.', 'outputIds');
  for (const key of ['sourceIds', 'outputIds'] as const) {
    for (const [index, id] of graph[key].entries()) {
      if (!ids.has(id)) context.add('DANGLING_EDGE_REF', 'Источник или выпуск ссылается на отсутствующую станцию.', `${key}[${index}]`, [id]);
    }
  }
  for (const [index, station] of graph.stations.entries()) {
    const path = `stations[${index}]`;
    const duration = station.elapsedCycleSec ?? station.durationSec;
    if (duration === null) context.add('MISSING_TIME_VALUE', 'Для станции не определена длительность.', `${path}.elapsedCycleSec`, [station.id]);
    else if (context.number(duration, `${path}.elapsedCycleSec`, [station.id])) durations.set(station.id, duration);
    if (station.cycleTimeSource === 'measured_elapsed') {
      context.add('PROVISIONAL_ELAPSED_CYCLE_TIME', 'В нижней оценке использован заданный замер времени цикла.', `${path}.elapsedCycleSec`, [station.id], 'warning');
    }
  }
  for (const [index, edge] of graph.edges.entries()) {
    const path = `edges[${index}]`;
    if (!ids.has(edge.from) || !ids.has(edge.to)) context.add('DANGLING_EDGE_REF', 'В расчётном графе есть связь с отсутствующей станцией.', path, [edge.id, edge.from, edge.to]);
    else if (ranks.get(edge.from)! >= ranks.get(edge.to)!) context.add('CYCLE_DETECTED', 'Связь нарушает топологический порядок расчётного графа.', path, [edge.id, edge.from, edge.to]);
    context.number(edge.batchSize, `${path}.batchSize`, [edge.id], { min: 1, integer: true, code: 'INVALID_BATCH_SIZE' });
    if (edge.transportTimeSec === null) context.add('MISSING_TIME_VALUE', 'Не определена длительность передачи.', `${path}.transportTimeSec`, [edge.id]);
    else context.number(edge.transportTimeSec, `${path}.transportTimeSec`, [edge.id]);
  }
  const fromSource = reachableIds(graph.sourceIds, graph.edges);
  const toOutput = reachableIds(graph.outputIds, graph.edges, true);
  for (const id of ids) {
    if (!fromSource.has(id)) context.add('UNREACHABLE_FROM_SOURCE', 'Станция недостижима от источника.', 'stations', [id]);
    if (!toOutput.has(id)) context.add('NO_PATH_TO_OUTPUT', 'От станции нет пути к выпуску.', 'stations', [id]);
  }
  return durations;
}

/** Longest path with blocking batch accumulation; resource queues are outside this lower bound. */
export function computeCriticalPathLowerBound(graph: NormalizedGraph): CriticalPathResult {
  const context = new ValidationContext();
  const durations = validateGraph(graph, context);
  const unavailable = (): CriticalPathResult => ({ criticalPathLowerBoundSec: null, criticalPathStationIds: [], diagnostics: context.diagnostics });
  if (context.diagnostics.some((diagnostic) => diagnostic.severity === 'error')) return unavailable();
  const incoming = new Map(graph.stations.map((station) => [station.id, graph.edges.filter((edge) => edge.to === station.id)]));
  const finish = new Map<string, number>();
  const predecessor = new Map<string, string>();
  const sources = new Set(graph.sourceIds);
  for (const id of graph.topologicalOrder) {
    let bestStart = sources.has(id) ? 0 : -Infinity;
    for (const edge of incoming.get(id)!) {
      const start = finish.get(edge.from)! + (edge.batchSize - 1) * durations.get(edge.from)! + edge.transportTimeSec!;
      if (!context.number(start, 'edges', [edge.id])) return unavailable();
      const previous = predecessor.get(id);
      if (start > bestStart || (start === bestStart && previous !== undefined && compareIds(edge.from, previous) < 0)) {
        bestStart = start;
        predecessor.set(id, edge.from);
      }
    }
    const end = bestStart + durations.get(id)!;
    if (!context.number(end, 'stations', [id])) return unavailable();
    finish.set(id, end);
  }
  const output = [...graph.outputIds].sort((left, right) => finish.get(right)! - finish.get(left)! || compareIds(left, right))[0]!;
  const path: string[] = [];
  let current: string | undefined = output;
  while (current !== undefined) { path.push(current); current = predecessor.get(current); }
  return { criticalPathLowerBoundSec: finish.get(output)!, criticalPathStationIds: path.reverse(), diagnostics: context.diagnostics };
}
