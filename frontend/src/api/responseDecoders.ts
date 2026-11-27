import { numberFromWire } from './dto';

export const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const strings = (value: Record<string, unknown>, keys: string[]) => keys.every(key => typeof value[key] === 'string');
const positiveInt = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 1;
const decimal = (value: unknown): boolean => {
  if (typeof value !== 'number' && typeof value !== 'string') return false;
  try { numberFromWire(value); return true; } catch { return false; }
};
const nullableDecimal = (value: unknown) => value === null || decimal(value);
export function validPage(value: unknown, item: (value: unknown) => boolean): boolean {
  return record(value) && Array.isArray(value.items) && value.items.every(item)
    && Number.isSafeInteger(value.total) && Number(value.total) >= 0 && positiveInt(value.limit)
    && Number.isSafeInteger(value.offset) && Number(value.offset) >= 0;
}
export function validProjectSummary(value: unknown): boolean {
  return record(value) && strings(value, ['id', 'team_id', 'name', 'template_code', 'active_sheet_id', 'created_at', 'updated_at'])
    && positiveInt(value.version) && positiveInt(value.schema_version) && positiveInt(value.sheets_count);
}
export function validInvite(value: unknown): boolean {
  return record(value) && strings(value, ['id', 'team_id', 'expires_at', 'created_at'])
    && ['leader', 'analyst', 'developer', 'checker'].includes(String(value.role)) && positiveInt(value.max_uses)
    && Number.isSafeInteger(value.used_count) && Number(value.used_count) >= 0 && Number(value.used_count) <= Number(value.max_uses)
    && (value.revoked_at === null || typeof value.revoked_at === 'string');
}
export function validRunSummary(value: unknown): boolean {
  return record(value) && strings(value, ['id', 'project_id', 'sheet_key', 'engine_version', 'input_hash', 'created_at'])
    && positiveInt(value.project_version) && positiveInt(value.schema_version)
    && nullableDecimal(value.valid_output) && nullableDecimal(value.raw_output) && nullableDecimal(value.vpp_min)
    && nullableDecimal(value.unit_cost_rub) && typeof value.division_by_zero === 'boolean';
}
export function validRun(value: unknown): boolean {
  return validRunSummary(value) && record(value) && record(value.input_snapshot) && record(value.summary)
    && Array.isArray(value.marks) && ['nzp_qty', 'nzp_rub', 'total_cost_rub', 'revenue_rub', 'profit_rub'].every(key => decimal(value[key]))
    && nullableDecimal(value.bottleneck_load_pct) && (value.bottleneck_node === null || typeof value.bottleneck_node === 'string')
    && (value.created_by_user_id === null || typeof value.created_by_user_id === 'string');
}
export function validAcceptance(value: unknown): boolean {
  if (!record(value) || !strings(value, ['id', 'project_id', 'run_id', 'sheet_key', 'created_at'])
    || !positiveInt(value.document_version) || typeof value.passed !== 'boolean' || !record(value.criteria)
    || (value.checked_by_user_id !== null && typeof value.checked_by_user_id !== 'string')) return false;
  const criteria = value.criteria;
  return ['output_ok', 'vpp_ok', 'time_unit_confirmed_ok', 'no_div_zero_ok'].every(key => typeof criteria[key] === 'boolean')
    && ['actual_output', 'output_deviation', 'actual_vpp_min', 'vpp_deviation_min'].every(key => nullableDecimal(criteria[key]))
    && decimal(criteria.target_output) && decimal(criteria.vpp_limit_min);
}
