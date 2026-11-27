import { describe, expect, it } from 'vitest';
import { ApiClient } from '../client';
import type { AuthSessionDto, LossDto, ProjectDto } from '../dto';
import { createEmptyProject } from '../../data/defaultConfigs';

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
const session = (id: string, token = id): AuthSessionDto => ({ access_token: token, token_type: 'bearer', expires_in: 900,
  user: { id, login: `${id}_analyst`, team_id: 't', team_code: 'team', team_title: 'Команда', role: 'analyst' } });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const unauthorized = () => json({ detail: 'Войдите.', code: 'AUTH_REQUIRED', field_errors: [] }, 401);

describe('independent API session and wire regressions', () => {
  it('reuses refreshed memory token for a late 401 without rotating refresh again', async () => {
    const late = deferred<Response>(), started = deferred<void>();
    let refreshes = 0, lateCalls = 0;
    const client = new ApiClient({ fetch: async (url, init) => {
      const path = String(url), token = new Headers(init?.headers).get('Authorization');
      if (path.endsWith('/auth/refresh')) { refreshes++; return json(session('u', 'new')); }
      if (path.endsWith('/late') && ++lateCalls === 1) { started.resolve(); return late.promise; }
      return token === 'Bearer new' ? json({ ok: true }) : unauthorized();
    } });
    client.setSession(session('u', 'old'));
    const delayed = client.request('/late'); await started.promise;
    await expect(client.request('/first')).resolves.toEqual({ ok: true });
    late.resolve(unauthorized());
    await expect(delayed).resolves.toEqual({ ok: true });
    expect(refreshes).toBe(1); expect(lateCalls).toBe(2);
  });

  it('shares a rejected refresh, never retries it recursively and clears memory credentials', async () => {
    const refresh = deferred<Response>(), started = deferred<void>(); let calls = 0;
    const client = new ApiClient({ fetch: async (url) => {
      if (String(url).endsWith('/auth/refresh')) { calls++; started.resolve(); return refresh.promise; }
      return unauthorized();
    } });
    client.setSession(session('u'));
    const pending = [client.request('/a'), client.request('/b'), client.request('/c')];
    const finished = Promise.allSettled(pending);
    await started.promise; refresh.resolve(unauthorized());
    const results = await finished;
    expect(results.every((r) => r.status === 'rejected' && r.reason.kind === 'unauthorized')).toBe(true);
    expect(calls).toBe(1); expect(client.getSession()).toBeNull();
  });

  it('replays JSON and idempotency headers once while enforcing browser-cookie transport settings', async () => {
    const seen: RequestInit[] = [];
    const client = new ApiClient({ fetch: async (url, init) => {
      seen.push(init!);
      return String(url).endsWith('/auth/refresh') ? json(session('u', 'fresh'))
        : new Headers(init?.headers).get('Authorization') === 'Bearer fresh' ? json({ saved: true }) : unauthorized();
    } });
    client.setSession(session('u', 'expired'));
    const body = JSON.stringify({ expected_version: 3, name: 'Непустой проект' });
    await client.request('/projects/p', { method: 'PUT', body, credentials: 'omit', cache: 'force-cache',
      headers: { Authorization: 'wrong', 'Idempotency-Key': 'same-key', 'X-Requested-With': 'wrong' } });
    expect(seen).toHaveLength(3);
    for (const init of seen) {
      expect(init.credentials).toBe('include'); expect(init.cache).toBe('no-store');
      expect(new Headers(init.headers).get('X-Requested-With')).toBe('XMLHttpRequest');
    }
    for (const index of [0, 2]) {
      expect(seen[index]?.body).toBe(body);
      expect(new Headers(seen[index]?.headers).get('Idempotency-Key')).toBe('same-key');
    }
    expect(new Headers(seen[1]?.headers).has('Authorization')).toBe(false);
  });

  it('an old refresh cannot replace a different session set while response JSON is pending', async () => {
    const decoded = deferred<unknown>(), started = deferred<void>();
    const response = json({}); response.json = () => { started.resolve(); return decoded.promise; };
    const client = new ApiClient({ fetch: async () => response });
    const refreshing = client.refresh();
    const settled = refreshing.catch((error: unknown) => error);
    await started.promise; client.setSession(session('new-owner')); decoded.resolve(session('old-owner'));
    await expect(settled).resolves.toMatchObject({ kind: 'unauthorized' });
    expect(client.getSession()?.user.id).toBe('new-owner');
  });

  it('returns isolated session copies so consumers cannot mutate the active identity', () => {
    const client = new ApiClient({ fetch: async () => json({}) });
    const original = session('u'); client.setSession(original);
    original.user.id = 'changed-before-read';
    const copy = client.getSession()!; copy.user.team_id = 'other'; copy.access_token = 'wrong';
    expect(client.getSession()).toEqual(session('u'));
  });

  it.each([{}, null])('rejects malformed successful loss responses as typed invalid-response (%s)', async (payload) => {
    const client = new ApiClient({ fetch: async () => json(payload) });
    const project = createEmptyProject('p', 't');
    const item = { id: 'loss', sheetId: project.activeSheetId, nodeOrEdgeId: 'n', nodeTitle: 'Узел',
      mudaType: 'Ожидание' as const, observation: 'Важная локальная карточка', whys: ['Причина'], rootWhyIndex: 0,
      ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
      d3Containment: '', d5Action: '', targetMetric: 'vpp' as const, d8Standardization: '', status: 'draft' as const };
    await expect(client.saveLoss('p', item, null)).rejects.toMatchObject({ kind: 'invalid-response' });
  });

  it.each([
    { analysis: null },
    { version: 0 },
    { analysis: { whys: 'Не массив' } },
  ])('rejects malformed loss fields without acknowledging a local update (%s)', async (invalidFields) => {
    const item = { id: 'loss', sheetId: 'sheet_1', nodeOrEdgeId: 'n', nodeTitle: 'Узел',
      mudaType: 'Ожидание' as const, observation: 'Локальная карточка', whys: ['Причина'], rootWhyIndex: 0,
      ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
      d3Containment: '', d5Action: '', targetMetric: 'vpp' as const, d8Standardization: '', status: 'draft' as const };
    const response: LossDto = { id: item.id, sheet_key: item.sheetId, node_or_edge_id: item.nodeOrEdgeId,
      node_title: item.nodeTitle, muda_type: item.mudaType, observation: item.observation, status: item.status,
      version: 2, updated_at: '2026-11-28T00:00:00Z', analysis: { whys: item.whys, rootWhyIndex: item.rootWhyIndex,
        ishikawa6M: item.ishikawa6M, d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '' } };
    const client = new ApiClient({ fetch: async () => json({ ...response, ...invalidFields }) });
    await expect(client.saveLoss('p', item, 1)).rejects.toMatchObject({ kind: 'invalid-response' });
    expect(item.whys).toEqual(['Причина']);
  });

  it('roundtrips nonempty 8D fields while project PUT omits separate losses and local metadata', async () => {
    const project = createEmptyProject('p', 't');
    const loss: LossDto = { id: 'l', sheet_key: 'sheet_1', node_or_edge_id: 'node', node_title: 'Узел',
      muda_type: 'Ожидание', observation: 'Наблюдение', status: 'applied', version: 6, updated_at: '2026-11-28T00:00:00Z',
      analysis: { whys: ['Почему 1', 'Почему 2'], rootWhyIndex: 1,
        ishikawa6M: { Люди: 'Люди', Оборудование: 'Оборудование', Материалы: 'Материалы', Методы: 'Методы', Среда: 'Среда', Измерения: 'Измерения' },
        d3Containment: 'Ограждение', d5Action: 'Действие', targetMetric: 'vpp', d8Standardization: 'Стандарт' } };
    const requests: { path: string; init?: RequestInit }[] = [];
    let returned = false;
    const client = new ApiClient({ fetch: async (url, init) => {
      requests.push({ path: String(url), init });
      if (!returned) { returned = true; return json(loss); }
      const detail: ProjectDto = { id: 'p', team_id: 't', name: 'Проект', template_code: 'custom', schema_version: 2,
        active_sheet_id: 'sheet_1', compare_baseline_sheet_id: null, version: 4, updated_at: loss.updated_at,
        sheets: project.sheets, losses: project.losses };
      return json(detail);
    } });
    const mapped = await client.saveLoss('p', { id: 'l', sheetId: loss.sheet_key, nodeOrEdgeId: loss.node_or_edge_id,
      nodeTitle: loss.node_title, mudaType: loss.muda_type, observation: loss.observation, ...loss.analysis, status: loss.status }, 5);
    expect(mapped).toMatchObject({ sheetId: 'sheet_1', version: 6, whys: ['Почему 1', 'Почему 2'], rootWhyIndex: 1,
      d3Containment: 'Ограждение', d5Action: 'Действие', d8Standardization: 'Стандарт' });
    expect(JSON.parse(String(requests[0]?.init?.body))).toMatchObject({ expected_version: 5, analysis: loss.analysis });
    project.losses = [mapped];
    project.syncMetadata = { localRevision: 10, serverVersion: 3, syncState: 'pending', lastSyncedAt: null };
    await client.updateProject(project, 3);
    const put = JSON.parse(String(requests[1]?.init?.body));
    expect(put).not.toHaveProperty('losses'); expect(put).not.toHaveProperty('syncMetadata');
  });
});
