import { assertSupportedDocumentVersions } from '../types/documentVersion';
import { isValidLossRootSource, migrateProjectDocument, type ComputedShiftMark, type LossCase8D, type ProcessSheet, type ProjectDocument, type SheetAnalysisResult } from '../types/domain';

export type Role = 'leader' | 'analyst' | 'developer' | 'checker';
export interface UserProfileDto {
  id: string; login: string; team_id: string; team_code: string; team_title: string; role: Role;
}
export interface AuthSessionDto {
  access_token: string; token_type: 'bearer'; expires_in: number; user: UserProfileDto;
}
export interface ErrorResponse {
  detail: string;
  code: string;
  field_errors: { field: string; message: string; code: string }[];
  meta?: { server_version?: number; server_updated_at?: string; [key: string]: unknown };
}
export interface PaginatedDto<T> { items: T[]; total: number; limit: number; offset: number }
export interface PageOptions { limit?: number; offset?: number; sortOrder?: 'asc' | 'desc' }
export interface ProjectListOptions extends PageOptions { sortBy?: 'updated_at' | 'created_at' | 'name' }
export interface SheetListOptions extends PageOptions { sheetId?: string }
export interface RunListOptions extends SheetListOptions { sortBy?: 'created_at' | 'valid_output' | 'vpp_min' }
export interface ProjectListItemDto {
  id: string; team_id: string; name: string; template_code: string; schema_version: number;
  active_sheet_id: string; sheets_count: number; version: number; created_at: string; updated_at: string;
}
export type TemplateDto = Record<string, unknown>;
export interface InviteDto {
  id: string; team_id: string; role: Role; max_uses: number; used_count: number;
  expires_at: string; revoked_at: string | null; created_at: string;
}
export interface CreatedInviteDto extends InviteDto { invite_code: string }
export type DecimalValue = number | string;
export interface ShiftRunSummaryDto {
  id: string; project_id: string; sheet_key: string; project_version: number; engine_version: string;
  schema_version: number; input_hash: string; valid_output: DecimalValue | null; raw_output: number | null;
  vpp_min: DecimalValue | null; unit_cost_rub: DecimalValue | null; division_by_zero: boolean; created_at: string;
}
export interface ShiftRunCreateDto {
  sheet_key: string; project_version: number; engine_version: string; schema_version: number;
  input_hash: string; input_snapshot: ProcessSheet; valid_output: number | null; raw_output: number | null;
  vpp_min: number | null; bottleneck_node: string | null; bottleneck_load_pct: number | null;
  nzp_qty: number; nzp_rub: number; total_cost_rub: number; revenue_rub: number; profit_rub: number;
  unit_cost_rub: number | null; division_by_zero: boolean; marks: ComputedShiftMark[]; summary: SheetAnalysisResult;
}
export interface ShiftRunDto extends ShiftRunSummaryDto {
  input_snapshot: ProcessSheet; bottleneck_node: string | null; bottleneck_load_pct: DecimalValue | null;
  nzp_qty: DecimalValue; nzp_rub: DecimalValue; total_cost_rub: DecimalValue; revenue_rub: DecimalValue;
  profit_rub: DecimalValue; marks: ComputedShiftMark[]; summary: SheetAnalysisResult; created_by_user_id: string | null;
}
export interface AcceptanceCriteriaDto {
  output_ok: boolean; actual_output: DecimalValue | null; target_output: DecimalValue; output_deviation: DecimalValue | null;
  vpp_ok: boolean; actual_vpp_min: DecimalValue | null; vpp_limit_min: DecimalValue; vpp_deviation_min: DecimalValue | null;
  time_unit_confirmed_ok: boolean; no_div_zero_ok: boolean;
}
export interface AcceptanceCheckDto {
  id: string; project_id: string; run_id: string; sheet_key: string; document_version: number;
  passed: boolean; criteria: AcceptanceCriteriaDto; checked_by_user_id: string | null; created_at: string;
}

/** Converts a wire Decimal only for presentation; null remains unknown. */
export function numberFromWire(value: DecimalValue | null): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' && (typeof value !== 'string'
    || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value))) throw new TypeError('Некорректное число сервера');
  const result = Number(value);
  if (!Number.isFinite(result)) throw new TypeError('Число сервера вне допустимого диапазона');
  return result;
}
export type LossAnalysis = Pick<LossCase8D, 'whys' | 'rootWhyIndex' | 'rootIshikawaBranch' | 'ishikawa6M' | 'd3Containment' | 'd5Action' | 'targetMetric' | 'd8Standardization' | 'linkedOptimizationAction'>;
export interface LossDto {
  id: string; sheet_key: string; node_or_edge_id: string; node_title: string;
  muda_type: LossCase8D['mudaType']; observation: string; analysis: LossAnalysis;
  status: LossCase8D['status']; version: number; updated_at: string;
}
export interface ProjectDto {
  id: string; team_id: string; name: string; template_code: string; schema_version: number;
  active_sheet_id: string; compare_baseline_sheet_id: string | null; version: number;
  updated_at: string; created_at?: string; sheets: ProcessSheet[]; losses: LossCase8D[];
}
export interface ProjectUpdateDto {
  expected_version: number; name: string; schema_version: number; active_sheet_id: string;
  compare_baseline_sheet_id: string | null; sheets: ProcessSheet[];
}
export function projectToUpdateDto(project: ProjectDocument, expectedVersion: number): ProjectUpdateDto {
  const document = migrateProjectDocument(project).document;
  return { expected_version: expectedVersion, name: document.name, schema_version: document.schemaVersion,
    active_sheet_id: document.activeSheetId, compare_baseline_sheet_id: document.compareBaselineSheetId,
    sheets: document.sheets };
}
export function projectFromDto(dto: ProjectDto): ProjectDocument {
  if (!dto || typeof dto.id !== 'string' || typeof dto.team_id !== 'string' || !Number.isInteger(dto.version)
    || dto.version < 1 || !Array.isArray(dto.sheets) || !Array.isArray(dto.losses)
    || typeof dto.name !== 'string' || typeof dto.updated_at !== 'string'
    || !dto.losses.every(isValidLossRootSource)
    || !dto.sheets.some(sheet => sheet.id === dto.active_sheet_id)) throw new TypeError('Некорректный ответ проекта');
  assertSupportedDocumentVersions({ schemaVersion: dto.schema_version, sheets: dto.sheets });
  return migrateProjectDocument({ id: dto.id, teamId: dto.team_id, name: dto.name, templateCode: dto.template_code,
    schemaVersion: dto.schema_version, activeSheetId: dto.active_sheet_id,
    compareBaselineSheetId: dto.compare_baseline_sheet_id, version: dto.version, updatedAt: dto.updated_at,
    sheets: dto.sheets, losses: dto.losses }).document;
}
export function lossFromDto(dto: LossDto): LossCase8D {
  const analysis = dto?.analysis;
  if (!dto || !['id', 'sheet_key', 'node_or_edge_id', 'node_title', 'observation', 'updated_at']
    .every(key => typeof dto[key as keyof LossDto] === 'string')
    || !Number.isSafeInteger(dto.version) || dto.version < 1
    || !['draft', 'applied'].includes(dto.status)
    || !['Перепроизводство', 'Избыточные запасы', 'Излишняя транспортировка', 'Лишние движения',
      'Избыточная обработка', 'Брак и переделка', 'Ожидание'].includes(dto.muda_type)
    || !analysis || !Array.isArray(analysis.whys) || analysis.whys.length > 5
    || !analysis.whys.every(why => typeof why === 'string')
    || !Number.isInteger(analysis.rootWhyIndex) || analysis.rootWhyIndex < -1 || analysis.rootWhyIndex > 4
    || !isValidLossRootSource(analysis)
    || !analysis.ishikawa6M || !(['Люди', 'Оборудование', 'Материалы', 'Методы', 'Среда', 'Измерения'] as const)
      .every(key => typeof analysis.ishikawa6M[key] === 'string')
    || !['d3Containment', 'd5Action', 'd8Standardization'].every(key => typeof analysis[key as keyof LossAnalysis] === 'string')
    || !['vpp', 'output', 'nzp'].includes(analysis.targetMetric)
    || (analysis.linkedOptimizationAction != null
      && !['pei_batch_1', 'rebalance_bottleneck', 'custom'].includes(analysis.linkedOptimizationAction))) {
    throw new TypeError('Некорректный ответ карточки потерь');
  }
  return { id: dto.id, sheetId: dto.sheet_key, nodeOrEdgeId: dto.node_or_edge_id, nodeTitle: dto.node_title,
    mudaType: dto.muda_type, observation: dto.observation, whys: [...analysis.whys], rootWhyIndex: analysis.rootWhyIndex,
    ishikawa6M: { ...analysis.ishikawa6M }, d3Containment: analysis.d3Containment, d5Action: analysis.d5Action,
    targetMetric: analysis.targetMetric, d8Standardization: analysis.d8Standardization,
    ...(analysis.rootIshikawaBranch !== undefined ? { rootIshikawaBranch: analysis.rootIshikawaBranch } : {}),
    ...(analysis.linkedOptimizationAction ? { linkedOptimizationAction: analysis.linkedOptimizationAction } : {}), status: dto.status,
    version: dto.version, updatedAt: dto.updated_at };
}
export function lossToDto(loss: LossCase8D) {
  const analysis: LossAnalysis = { whys: [...loss.whys], rootWhyIndex: loss.rootWhyIndex,
    rootIshikawaBranch: loss.rootIshikawaBranch ?? null,
    ishikawa6M: { ...loss.ishikawa6M }, d3Containment: loss.d3Containment, d5Action: loss.d5Action,
    targetMetric: loss.targetMetric, d8Standardization: loss.d8Standardization };
  if (loss.linkedOptimizationAction !== undefined) analysis.linkedOptimizationAction = loss.linkedOptimizationAction;
  return { node_or_edge_id: loss.nodeOrEdgeId, node_title: loss.nodeTitle, muda_type: loss.mudaType,
    observation: loss.observation, analysis, status: loss.status };
}
