import type { ComputedShiftMark, PersonnelMetrics, ProcessSheet, StationMetrics } from '../types/domain';
import { compareIds } from './graphValidation';
import { rejectSimulation, simulationDiagnostic } from './simulationPreflight';
import type { OutputRecord, RuntimeResult, ServiceInterval, SimulationRun, SimulationSettings } from './simulationTypes';

function elapsed(interval: ServiceInterval, horizon: number): number {
  return Math.max(0, Math.min(interval.end, horizon) - interval.start);
}

function sumTime(intervals: ServiceInterval[], horizon: number): number {
  return intervals.reduce((sum, interval) => sum + elapsed(interval, horizon), 0);
}

function calendarTime(intervals: ServiceInterval[], horizon: number): number {
  let total = 0, previousEnd = 0;
  for (const interval of [...intervals].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const end = Math.min(interval.end, horizon);
    total += Math.max(0, end - Math.max(previousEnd, interval.start));
    previousEnd = Math.max(previousEnd, end);
  }
  return total;
}

function classifyOutputs(runtime: RuntimeResult, sheet: ProcessSheet): OutputRecord[] {
  const { defectSequence, reworkSequence, qualityYieldPct } = sheet.shiftConfig;
  return runtime.outputs.map((output, index) => {
    const defect = defectSequence !== undefined ? defectSequence[index] === true
      : Math.floor((index + 1) * qualityYieldPct / 100) === Math.floor(index * qualityYieldPct / 100);
    const status: OutputRecord['status'] = defect ? 'defect' : reworkSequence?.[index] ? 'rework' : 'good';
    return { ...output, status };
  });
}

function marksFor(sheet: ProcessSheet, outputs: OutputRecord[], diagnostics: SimulationRun['diagnostics'], horizonSec: number): ComputedShiftMark[] {
  if (sheet.shiftConfig.marksMode === 'manual') return sheet.manualMarks.map((mark) => ({ ...mark, deviation: mark.fact - mark.plan }));
  const config = sheet.shiftConfig;
  const minutes = config.controlMarkMinutes ?? [2, 4, 6, 8, 10, 12, 14, 16, 18, 20].filter((minute) => minute <= config.durationMin);
  if (config.planProfile !== 'custom') diagnostics.push(simulationDiagnostic('PROVISIONAL_PLAN_PROFILE', 'План выпуска рассчитан линейно по длительности смены.', 'shiftConfig.planProfile'));
  return minutes.filter((minute) => minute <= config.durationMin && minute * 60 <= horizonSec).map((minute) => {
    const plan = config.planProfile === 'custom' ? config.customPlanByMinute?.[minute]
      : Math.round(config.targetOutput * minute / config.durationMin);
    if (plan === undefined || !Number.isFinite(plan) || plan < 0) rejectSimulation('Для каждой контрольной отметки нужен явный пользовательский план.', 'shiftConfig.customPlanByMinute');
    const fact = outputs.filter((output) => output.status === 'good' && output.timeSec <= minute * 60).length;
    return { minute, plan, fact, deviation: fact - plan, reason: '' };
  });
}

function personnelFor(settings: SimulationSettings, sheet: ProcessSheet, runtime: RuntimeResult): PersonnelMetrics {
  const active = settings.graph.stations.filter((s) => s.kind !== 'warehouse' && s.kind !== 'output');
  const graphOtkStaff = active.filter((s) => s.isOtk).reduce((sum, s) => sum + s.staff, 0);
  const separateOtk = sheet.finance.deriveCountsFromGraph ? 0 : Math.max(0, sheet.finance.otkCount - graphOtkStaff);
  const totalOperatorsCount = active.reduce((sum, s) => sum + s.staff, settings.logistCapacity + separateOtk);
  const horizon = settings.horizonSec;
  const totalAvailablePersonSec = totalOperatorsCount * horizon;
  const totalBusyPersonSec = active.reduce((sum, s) => sum + sumTime(runtime.serviceByStation.get(s.id)!, horizon)
    * (s.executionMode === 'parallel_split' ? s.staff : 1), sumTime(runtime.logistIntervals, horizon));
  const personnelIdlePct = totalAvailablePersonSec === 0 ? null
    : 100 * (1 - totalBusyPersonSec / totalAvailablePersonSec);
  const busyCalendar = active.reduce((sum, s) => sum + calendarTime(runtime.serviceByStation.get(s.id)!, horizon), 0);
  return {
    totalOperatorsCount, totalAvailablePersonSec, totalBusyPersonSec, personnelIdlePct,
    stationIdlePct: active.length === 0 ? null : 100 * (1 - busyCalendar / (active.length * horizon)),
    idleLimitPct: sheet.personnel.idleLimitPct,
    exceedsIdleLimit: personnelIdlePct !== null && personnelIdlePct > sheet.personnel.idleLimitPct,
    workScore: sheet.personnel.workScore, teamScore: sheet.personnel.teamScore, leaderScore: sheet.personnel.leaderScore,
  };
}

/** Aggregates observed intervals, never future scheduled service or invented rework. */
export function buildSimulationResult(settings: SimulationSettings, sheet: ProcessSheet, runtime: RuntimeResult): SimulationRun {
  const horizonSec = settings.horizonSec;
  const outputs = classifyOutputs(runtime, sheet);
  const good = outputs.filter((output) => output.status === 'good');
  const goodLeadTimes = good.map((output) => output.leadTimeSec).sort((a, b) => a - b);
  const middle = Math.floor(goodLeadTimes.length / 2);
  const firstGood = good[0]?.leadTimeSec ?? null;
  const diagnostics = [...settings.diagnostics];
  if (runtime.edgeBufferHistory.status === 'limit_exceeded') diagnostics.push(simulationDiagnostic(
    'BUFFER_HISTORY_LIMIT_EXCEEDED',
    'История очередей не записана: превышен лимит 200 000 изменений. Итоговое состояние буферов доступно.',
    'simulation.edgeBufferHistory',
  ));
  if (runtime.stalled) diagnostics.push(simulationDiagnostic('SIMULATION_STALLED', 'Поток остановился с остатком НЗП: неполная партия, недостающий комплект или заблокированный буфер.'));
  const stationMetrics: StationMetrics[] = [...settings.graph.stations]
    .filter((s) => runtime.serviceByStation.has(s.id)).sort((a, b) => compareIds(a.id, b.id)).map((station) => {
      const busyTimeSec = sumTime(runtime.serviceByStation.get(station.id)!, horizonSec);
      const availableTimeSec = horizonSec * (station.executionMode === 'parallel_independent' ? station.staff : 1);
      return {
        stationId: station.id, title: station.title, code: station.code, durationSec: station.durationSec,
        elapsedCycleSec: station.elapsedCycleSec, staff: station.staff, loadPct: null, isOverTakt: null,
        simulatedUtilizationPct: 100 * busyTimeSec / availableTimeSec, busyTimeSec, availableTimeSec,
        processedUnits: runtime.processedByStation.get(station.id)!,
      };
    });
  const logistBusyTimeSec = sumTime(runtime.logistIntervals, horizonSec);
  const result: SimulationRun = {
    simulation: {
      edgeBufferHistory: runtime.edgeBufferHistory,
      completed: runtime.completed, horizonSec, rawOutput: outputs.length, goodOutput: good.length,
      defectUnits: outputs.filter((output) => output.status === 'defect').length,
      reworkUnits: outputs.filter((output) => output.status === 'rework').length,
      firstRawOutputLeadTimeSec: outputs[0]?.leadTimeSec ?? null, firstGoodOutputLeadTimeSec: firstGood,
      meanGoodLeadTimeSec: good.length ? goodLeadTimes.reduce((sum, value) => sum + value, 0) / good.length : null,
      medianGoodLeadTimeSec: good.length ? good.length % 2 ? goodLeadTimes[middle]!
        : (goodLeadTimes[middle - 1]! + goodLeadTimes[middle]!) / 2 : null,
      simulatedVppSec: firstGood, logistBusyTimeSec,
      logistUtilizationPct: settings.logistCapacity ? 100 * logistBusyTimeSec / (horizonSec * settings.logistCapacity) : null,
      vaTimeSec: stationMetrics.reduce((sum, station) => sum + station.busyTimeSec, 0), nvaTimeSec: runtime.nvaTimeSec,
    },
    stationMetrics, marks: marksFor(sheet, outputs, diagnostics, horizonSec), personnel: personnelFor(settings, sheet, runtime),
    diagnostics, outputs, trace: runtime.trace, remainingByEdge: runtime.remainingByEdge,
  };
  // Finite input can still overflow an aggregate; fail closed rather than serialize Infinity.
  function assertFinite(value: unknown): void {
    if (typeof value === 'number' && !Number.isFinite(value)) rejectSimulation('Переполнение агрегатов симуляции.', '', [], 'SIMULATION_LIMIT_EXCEEDED');
    if (value && typeof value === 'object') for (const item of Object.values(value)) assertFinite(item);
  }
  assertFinite(result);
  return result;
}
