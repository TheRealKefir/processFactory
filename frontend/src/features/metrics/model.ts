import type { ProcessSheet, SheetAnalysisResult } from '../../types/domain';

/** Reuse a candidate's changes on the current sheet without retaining its temporary identity. */
export function withSheetIdentity(candidate: ProcessSheet, current: ProcessSheet): ProcessSheet {
  return { ...candidate, id: current.id, name: current.name,
    nodes: candidate.nodes.map(node => node.refSheetId === candidate.id ? { ...node, refSheetId: current.id } : node) };
}

export type ParsedDraft = { ok: true; value: number } | { ok: false; message: string };
export function parseNumericDraft(text: string, min = 0, max = Number.MAX_SAFE_INTEGER, integer = false): ParsedDraft {
  const normalized = text.trim().replace(',', '.');
  if (!normalized || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) {
    return { ok: false, message: 'Введите число. Незавершённое значение сохранено в поле.' };
  }
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) {
    return { ok: false, message: `Нужно ${integer ? 'целое ' : ''}число от ${min} до ${max}.` };
  }
  return { ok: true, value };
}
export const num = (value: number | null | undefined, digits = 2): string => value == null || !Number.isFinite(value)
  ? '—' : value.toLocaleString('ru-RU', { maximumFractionDigits: digits });
export const rub = (value: number | null | undefined): string => value == null ? '—' : `${num(value)} ₽`;
export function visibleOutput(sheet: ProcessSheet, analysis: SheetAnalysisResult, stale: boolean): number | null {
  if (stale) return null;
  if (sheet.shiftConfig.marksMode === 'auto' && !analysis.simulation && !sheet.testDivZeroMode) return null;
  return analysis.effectiveValidOutput;
}
export function financialAvailable(analysis: SheetAnalysisResult): boolean {
  return !analysis.errors.some(item => item.fieldPath === 'finance' || item.fieldPath.startsWith('finance.')
    || item.fieldPath === 'nzpItems' || item.fieldPath.startsWith('nzpItems['));
}
export function localAcceptance(sheet: ProcessSheet, analysis: SheetAnalysisResult, stale: boolean) {
  const output = visibleOutput(sheet, analysis, stale);
  return [
    { label: 'План выпуска', passed: output !== null && output >= sheet.shiftConfig.targetOutput,
      actual: `${num(output)} / ${num(sheet.shiftConfig.targetOutput)} шт` },
    { label: 'Лимит ВПП', passed: !stale && analysis.simulatedVppSec !== null && analysis.simulatedVppSec <= sheet.shiftConfig.vppLimitMin * 60,
      actual: `${num(stale ? null : analysis.simulatedVppSec === null ? null : analysis.simulatedVppSec / 60)} / ${num(sheet.shiftConfig.vppLimitMin)} мин` },
    { label: 'Единицы времени', passed: sheet.shiftConfig.timeUnitConfirmed, actual: sheet.shiftConfig.timeUnitConfirmed ? 'Секунды подтверждены' : 'Не подтверждены' },
    { label: 'Защита себестоимости', passed: !stale && output !== null && output > 0 && financialAvailable(analysis) && !analysis.finance.divisionByZero,
      actual: output === null ? 'Выпуск неизвестен' : analysis.finance.divisionByZero ? 'Нулевой выпуск (div/0)' : 'Деление на ноль исключено' },
  ];
}
