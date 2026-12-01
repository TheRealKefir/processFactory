import { CURRENT_ENGINE_VERSION, CURRENT_SCHEMA_VERSION, type ProcessSheet, type SheetAnalysisResult } from '../types/domain';
import { computeInputHash } from '../engine/hash';
import type { ShiftRunCreateDto } from './dto';

export type RunValidationCode = 'RUN_ANALYSIS_STALE' | 'RUN_ANALYSIS_INVALID' | 'RUN_OUTPUT_UNAVAILABLE' | 'RUN_VALUE_INVALID';
export class RunValidationError extends TypeError {
  readonly kind = 'validation';
  constructor(readonly code: RunValidationCode, message: string) {
    super(message);
    this.name = 'RunValidationError';
  }
}

/** Persist the exact final state without copying the potentially large live timeline. */
export function compactAnalysisSnapshot(analysis: SheetAnalysisResult): SheetAnalysisResult {
  const simulation = analysis.simulation;
  const history = simulation?.edgeBufferHistory;
  if (!simulation || !history) return structuredClone(analysis);
  return structuredClone({ ...analysis, simulation: { ...simulation,
    edgeBufferHistory: { timelineVersion: history.timelineVersion, source: history.source,
      status: 'not_recorded', final: history.final } } });
}

/** Snapshot values stay exact: display rounding is not part of persistence. */
export function runToDto(sheet: ProcessSheet, analysis: SheetAnalysisResult, projectVersion: number): ShiftRunCreateDto {
  if (analysis.calculationMetadata.engineVersion !== CURRENT_ENGINE_VERSION
    || analysis.calculationMetadata.schemaVersion !== CURRENT_SCHEMA_VERSION
    || sheet.schemaVersion !== CURRENT_SCHEMA_VERSION
    || analysis.calculationMetadata.inputHash !== computeInputHash(sheet)) {
    throw new RunValidationError('RUN_ANALYSIS_STALE', 'Лист изменился после расчёта. Повторите расчёт перед сохранением прогона.');
  }
  if (analysis.isValid !== true || analysis.errors.length > 0 || analysis.outputStatus !== 'OK' || !analysis.simulation) {
    throw new RunValidationError('RUN_ANALYSIS_INVALID', 'Прогон недоступен: исправьте ошибки расчёта, задайте конечную подачу и заполните ручные отметки.');
  }
  if (analysis.effectiveValidOutput === null || !Number.isFinite(analysis.effectiveValidOutput) || analysis.effectiveValidOutput < 0) {
    throw new RunValidationError('RUN_OUTPUT_UNAVAILABLE', 'Прогон недоступен: годный выпуск неизвестен или некорректен.');
  }
  return {
    sheet_key: sheet.id, project_version: projectVersion,
    engine_version: analysis.calculationMetadata.engineVersion, schema_version: analysis.calculationMetadata.schemaVersion,
    input_hash: analysis.calculationMetadata.inputHash, input_snapshot: structuredClone(sheet),
    valid_output: analysis.effectiveValidOutput, raw_output: analysis.simulation?.rawOutput ?? null,
    vpp_min: analysis.simulatedVppSec === null ? null : analysis.simulatedVppSec / 60,
    bottleneck_node: analysis.bottleneck.title, bottleneck_load_pct: analysis.bottleneck.loadPct,
    nzp_qty: analysis.nzp.totalQtyWithoutFasteners, nzp_rub: analysis.nzp.totalRubWithoutFasteners,
    total_cost_rub: analysis.finance.totalPeriodCostRub, revenue_rub: analysis.finance.revenueRub,
    profit_rub: analysis.finance.profitRub, unit_cost_rub: analysis.finance.unitCostRub,
    division_by_zero: analysis.finance.divisionByZero, marks: structuredClone(analysis.marks), summary: compactAnalysisSnapshot(analysis),
  };
}

export function encodeRun(dto: ShiftRunCreateDto): string {
  return JSON.stringify(dto, (_key, value: unknown) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new RunValidationError('RUN_VALUE_INVALID', 'Прогон содержит некорректное числовое значение.');
    return value;
  });
}
