import { assertSupportedDocumentVersions, UnsupportedSchemaVersionError } from '../types/documentVersion';
import { migrateProjectDocument, type LossCase8D, type ProcessSheet, type ProjectDocument, type SheetAnalysisResult } from '../types/domain';
import { lossFromDto, lossToDto, projectFromDto, projectToUpdateDto, type AuthSessionDto, type ErrorResponse, type LossDto, type ProjectDto } from './dto';
import type { AcceptanceCheckDto, CreatedInviteDto, InviteDto, PageOptions, PaginatedDto, ProjectListItemDto,
  ProjectListOptions, Role, RunListOptions, SheetListOptions, ShiftRunDto, ShiftRunSummaryDto, TemplateDto } from './dto';
import { record, validAcceptance, validInvite, validPage, validProjectSummary, validRun, validRunSummary } from './responseDecoders';
import { encodeRun, runToDto } from './runDto';

export type ApiErrorKind = 'offline' | 'unauthorized' | 'conflict' | 'http' | 'invalid-response';
export class ApiError extends Error {
  constructor(readonly kind: ApiErrorKind, readonly status: number, readonly response: ErrorResponse) {
    super(response.detail); this.name = 'ApiError';
  }
}
const unauthorized = () => new ApiError('unauthorized', 401, { detail: 'Сессия завершена. Войдите снова.', code: 'AUTH_REQUIRED', field_errors: [] });
const invalidResponse = () => new ApiError('invalid-response', 0, { detail: 'Сервер вернул некорректные данные.', code: 'INVALID_RESPONSE', field_errors: [] });
export interface ApiClientOptions { fetch?: typeof fetch; baseUrl?: string }
function checked<T>(value: unknown, valid: (value: unknown) => boolean): T {
  if (!valid(value)) throw invalidResponse();
  return structuredClone(value) as T;
}
function query(options: PageOptions & { sheetId?: string; sortBy?: string; status?: string } = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of [['limit', options.limit], ['offset', options.offset], ['sheet_key', options.sheetId],
    ['sort_by', options.sortBy], ['sort_order', options.sortOrder], ['status', options.status]] as const) {
    if (value !== undefined) params.set(key, String(value));
  }
  return params.size ? `?${params}` : '';
}

/** Токен и подписки существуют только в памяти. Cookie управляется браузером. */
export class ApiClient {
  private session: AuthSessionDto | null = null;
  private epoch = 0;
  private refreshFlight: Promise<AuthSessionDto> | null = null;
  private listeners = new Set<(session: AuthSessionDto | null) => void>();
  private readonly transport: typeof fetch;
  private readonly baseUrl: string;
  constructor(options: ApiClientOptions = {}) {
    this.transport = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.baseUrl = (options.baseUrl ?? '/api').replace(/\/$/, '');
  }
  getSession(): AuthSessionDto | null { return structuredClone(this.session); }
  setSession(session: AuthSessionDto): void { this.epoch++; this.publish(session); }
  clearSession(): void { this.epoch++; this.refreshFlight = null; this.publish(null); }
  subscribe(listener: (session: AuthSessionDto | null) => void): () => void {
    this.listeners.add(listener); return () => this.listeners.delete(listener);
  }
  private publish(session: AuthSessionDto | null): void {
    this.session = structuredClone(session);
    this.listeners.forEach(listener => listener(this.getSession()));
  }
  async refresh(): Promise<AuthSessionDto> {
    if (this.refreshFlight) return this.refreshFlight;
    const epoch = this.epoch;
    const flight = (async () => {
      try {
        const response = await this.send('/auth/refresh', { method: 'POST' });
        const session = await this.decodeSession(response);
        if (epoch !== this.epoch) throw unauthorized();
        this.publish(session);
        return session;
      } catch (error) {
        if (epoch === this.epoch && error instanceof ApiError && error.kind === 'unauthorized') this.clearSession();
        throw error;
      }
    })();
    this.refreshFlight = flight;
    try { return await flight; }
    finally { if (this.refreshFlight === flight) this.refreshFlight = null; }
  }
  async request<T = unknown>(path: string, init: RequestInit = {}, authenticated = true): Promise<T> {
    const epoch = this.epoch;
    const token = authenticated ? this.session?.access_token : undefined;
    let response = await this.send(path, init, token);
    if (authenticated && response.status === 401) {
      if (epoch !== this.epoch) throw unauthorized();
      if (!this.session?.access_token || this.session.access_token === token) await this.refresh();
      if (epoch !== this.epoch) throw unauthorized();
      response = await this.send(path, init, this.session?.access_token);
    }
    if (authenticated && epoch !== this.epoch) throw unauthorized();
    if (!response.ok) {
      const error = await this.decodeError(response);
      if (authenticated && epoch !== this.epoch) throw unauthorized();
      if (authenticated && error.kind === 'unauthorized') this.clearSession();
      throw error;
    }
    if (response.status === 204) return undefined as T;
    let result: T;
    try { result = await response.json() as T; } catch { throw invalidResponse(); }
    if (authenticated && epoch !== this.epoch) throw unauthorized();
    return result;
  }
  async login(login: string, password: string): Promise<AuthSessionDto> {
    return this.authenticate('/auth/login', { login, password });
  }
  async join(inviteCode: string, login: string, password: string): Promise<AuthSessionDto> {
    return this.authenticate('/auth/join', { invite_code: inviteCode, login, password });
  }
  async createTeam(teamCode: string, teamTitle: string, leaderLogin: string, password: string): Promise<AuthSessionDto> {
    return this.authenticate('/teams', { team_code: teamCode, team_title: teamTitle, leader_login: leaderLogin, password });
  }
  private async authenticate(path: string, body: object): Promise<AuthSessionDto> {
    this.clearSession();
    const epoch = this.epoch;
    const response = await this.send(path, { method: 'POST', body: JSON.stringify(body) });
    const session = await this.decodeSession(response);
    if (epoch !== this.epoch) throw unauthorized();
    this.setSession(session);
    return session;
  }
  async logout(): Promise<void> {
    this.clearSession();
    await this.request('/auth/logout', { method: 'POST' }, false);
  }
  async listProjects(options: ProjectListOptions = {}): Promise<PaginatedDto<ProjectListItemDto>> {
    return checked(await this.request(`/projects${query(options)}`), value => validPage(value, validProjectSummary));
  }
  async createProject(name: string, initialDocument?: ProjectDocument): Promise<ProjectDocument> {
    const body: Record<string, unknown> = { name, source: initialDocument ? 'import' : 'empty' };
    if (initialDocument) {
      assertSupportedDocumentVersions(initialDocument);
      const { syncMetadata: _syncMetadata, ...document } = migrateProjectDocument(initialDocument).document;
      body.initial_document = document;
    }
    const dto = await this.request<ProjectDto>('/projects', { method: 'POST', body: JSON.stringify(body) });
    try { return projectFromDto(dto); } catch (error) {
      if (error instanceof UnsupportedSchemaVersionError) throw error;
      throw invalidResponse();
    }
  }
  async deleteProject(id: string): Promise<void> {
    await this.request(`/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  async listTemplates(): Promise<{ items: TemplateDto[] }> {
    return checked(await this.request('/templates'), value => record(value) && Array.isArray(value.items) && value.items.every(record));
  }
  async createInvite(teamId: string, role: Role, expiresInHours = 24, maxUses = 1): Promise<CreatedInviteDto> {
    return checked(await this.request(`/teams/${encodeURIComponent(teamId)}/invites`, { method: 'POST',
      body: JSON.stringify({ role, expires_in_hours: expiresInHours, max_uses: maxUses }) }),
    value => validInvite(value) && record(value) && typeof value.invite_code === 'string');
  }
  async listInvites(teamId: string, options: PageOptions & { sortBy?: 'created_at' | 'expires_at' } = {}): Promise<PaginatedDto<InviteDto>> {
    return checked(await this.request(`/teams/${encodeURIComponent(teamId)}/invites${query(options)}`), value => validPage(value, validInvite));
  }
  async revokeInvite(teamId: string, inviteId: string): Promise<void> {
    await this.request(`/teams/${encodeURIComponent(teamId)}/invites/${encodeURIComponent(inviteId)}`, { method: 'DELETE' });
  }
  async listRuns(projectId: string, options: RunListOptions = {}): Promise<PaginatedDto<ShiftRunSummaryDto>> {
    return checked(await this.request(`/projects/${encodeURIComponent(projectId)}/runs${query(options)}`), value => validPage(value, validRunSummary));
  }
  async createRun(projectId: string, sheet: ProcessSheet, analysis: SheetAnalysisResult, projectVersion: number): Promise<ShiftRunDto> {
    const body = encodeRun(runToDto(sheet, analysis, projectVersion));
    return checked(await this.request(`/projects/${encodeURIComponent(projectId)}/runs`, { method: 'POST', body }), validRun);
  }
  async getRun(projectId: string, runId: string): Promise<ShiftRunDto> {
    return checked(await this.request(`/projects/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(runId)}`), validRun);
  }
  async checkAcceptance(projectId: string, runId: string, sheetId: string): Promise<AcceptanceCheckDto> {
    return checked(await this.request(`/projects/${encodeURIComponent(projectId)}/acceptance-check`, { method: 'POST',
      body: JSON.stringify({ run_id: runId, sheet_key: sheetId }) }), validAcceptance);
  }
  async listAcceptanceChecks(projectId: string, options: SheetListOptions = {}): Promise<PaginatedDto<AcceptanceCheckDto>> {
    return checked(await this.request(`/projects/${encodeURIComponent(projectId)}/acceptance-checks${query(options)}`), value => validPage(value, validAcceptance));
  }
  async getProject(id: string): Promise<ProjectDocument> {
    try { return projectFromDto(await this.request<ProjectDto>(`/projects/${encodeURIComponent(id)}`)); }
    catch (error) { if (error instanceof ApiError || error instanceof UnsupportedSchemaVersionError) throw error; throw invalidResponse(); }
  }
  async updateProject(project: ProjectDocument, expectedVersion: number, idempotencyKey?: string): Promise<ProjectDocument> {
    const dto = await this.request<ProjectDto>(`/projects/${encodeURIComponent(project.id)}`, {
      method: 'PUT', body: JSON.stringify(projectToUpdateDto(project, expectedVersion)),
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {},
    });
    try { return projectFromDto(dto); } catch (error) {
      if (error instanceof UnsupportedSchemaVersionError) throw error;
      throw invalidResponse();
    }
  }
  async saveLoss(projectId: string, loss: LossCase8D, expectedVersion: number | null): Promise<LossCase8D> {
    const path = `/projects/${encodeURIComponent(projectId)}/losses`;
    const body = expectedVersion === null ? { id: loss.id, sheet_key: loss.sheetId, ...lossToDto(loss) }
      : { expected_version: expectedVersion, ...lossToDto(loss) };
    const dto = await this.request<LossDto>(expectedVersion === null ? path : `${path}/${encodeURIComponent(loss.id)}`, {
      method: expectedVersion === null ? 'POST' : 'PUT', body: JSON.stringify(body),
    });
    try { return lossFromDto(dto); } catch { throw invalidResponse(); }
  }
  async listLosses(projectId: string, options: SheetListOptions & { status?: LossCase8D['status'] } = {}): Promise<PaginatedDto<LossCase8D>> {
    const data = await this.request<PaginatedDto<LossDto>>(`/projects/${encodeURIComponent(projectId)}/losses${query(options)}`);
    if (!validPage(data, record)) throw invalidResponse();
    try { return { ...data, items: data.items.map(lossFromDto) }; } catch { throw invalidResponse(); }
  }
  async deleteLoss(projectId: string, lossId: string): Promise<void> {
    await this.request(`/projects/${encodeURIComponent(projectId)}/losses/${encodeURIComponent(lossId)}`, { method: 'DELETE' });
  }
  private async send(path: string, init: RequestInit, token?: string): Promise<Response> {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('://')) throw new TypeError('Недопустимый путь API');
    const headers = new Headers(init.headers);
    headers.set('X-Requested-With', 'XMLHttpRequest');
    if (init.body !== undefined && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (token) headers.set('Authorization', `Bearer ${token}`);
    else headers.delete('Authorization');
    try { return await this.transport(`${this.baseUrl}${path}`, { ...init, headers, credentials: 'include', cache: 'no-store' }); }
    catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new ApiError('offline', 0, { detail: 'Нет связи с сервером. Изменения сохранены на устройстве.', code: 'NETWORK_OFFLINE', field_errors: [] });
    }
  }
  private async decodeSession(response: Response): Promise<AuthSessionDto> {
    if (!response.ok) throw await this.decodeError(response);
    let session: AuthSessionDto;
    try { session = await response.json() as AuthSessionDto; } catch { throw invalidResponse(); }
    if (!session || typeof session.access_token !== 'string' || session.token_type !== 'bearer'
      || !session.user || typeof session.user.team_id !== 'string' || typeof session.user.id !== 'string'
      || !['leader', 'analyst', 'developer', 'checker'].includes(session.user.role)) throw invalidResponse();
    return session;
  }
  private async decodeError(response: Response): Promise<ApiError> {
    let body: ErrorResponse = { detail: 'Не удалось выполнить запрос. Повторите попытку.', code: 'HTTP_ERROR', field_errors: [] };
    try {
      const value: unknown = await response.json();
      if (typeof value === 'object' && value !== null && 'detail' in value && typeof value.detail === 'string' && 'code' in value && typeof value.code === 'string') {
        const parsed = value as ErrorResponse;
        body = { detail: parsed.detail, code: parsed.code, field_errors: Array.isArray(parsed.field_errors) ? parsed.field_errors : [], meta: parsed.meta };
      }
    } catch { /* HTML и пустые ответы не показываются пользователю. */ }
    return new ApiError(response.status === 401 ? 'unauthorized' : response.status === 409 ? 'conflict' : 'http', response.status, body);
  }
}
