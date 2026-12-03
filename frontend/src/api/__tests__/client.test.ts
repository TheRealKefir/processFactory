import { describe, expect, it } from 'vitest';
import { ApiClient, ApiError } from '../client';
import { projectToUpdateDto, projectFromDto } from '../dto';
import { createEmptyProject } from '../../data/defaultConfigs';

const profile = { id: 'user', login: 'team_analyst', team_id: 'team', team_code: 'team', team_title: 'Команда', role: 'analyst' as const };
const session = { access_token: 'fresh', token_type: 'bearer' as const, expires_in: 900, user: profile };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

describe('API transport', () => {
  it('refreshes simultaneous 401 requests once and retries with the new memory token', async () => {
    let refreshes = 0;
    const client = new ApiClient({ fetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      if (String(input).endsWith('/auth/refresh')) {
        refreshes++;
        expect(init?.credentials).toBe('include');
        expect(headers.get('X-Requested-With')).toBe('XMLHttpRequest');
        await Promise.resolve();
        return json(session);
      }
      return headers.get('Authorization') === 'Bearer fresh' ? json({ ok: true }) : json({ detail: 'Войдите снова', code: 'AUTH_TOKEN_EXPIRED', field_errors: [] }, 401);
    } });
    client.setSession({ ...session, access_token: 'expired' });
    expect(await Promise.all([client.request('/projects/a'), client.request('/projects/b')])).toEqual([{ ok: true }, { ok: true }]);
    expect(refreshes).toBe(1);
    expect(client.getSession()?.access_token).toBe('fresh');
  });

  it('retries unauthorized requests at most once and clears the rejected session', async () => {
    let calls = 0;
    const client = new ApiClient({ fetch: async (url) => {
      calls++;
      return String(url).endsWith('/auth/refresh') ? json(session) : json({ detail: 'Нет доступа', code: 'AUTH_REQUIRED', field_errors: [] }, 401);
    } });
    await expect(client.request('/projects/a')).rejects.toMatchObject({ kind: 'unauthorized', status: 401 });
    expect(calls).toBe(3);
    expect(client.getSession()).toBeNull();
  });

  it('distinguishes network outages, structured 409 and invalid server responses', async () => {
    const offline = new ApiClient({ fetch: async () => { throw new TypeError('network'); } });
    await expect(offline.request('/projects/a')).rejects.toMatchObject({ kind: 'offline', status: 0 });
    const conflict = new ApiClient({ fetch: async () => json({ detail: 'Конфликт версий', code: 'VERSION_CONFLICT', field_errors: [], meta: { server_version: 4 } }, 409) });
    await expect(conflict.request('/projects/a')).rejects.toMatchObject({ kind: 'conflict', response: { meta: { server_version: 4 } } });
    const invalid = new ApiClient({ fetch: async () => new Response('<html>error</html>', { status: 502 }) });
    await expect(invalid.request('/projects/a')).rejects.toBeInstanceOf(ApiError);
  });

  it('does not restore a refresh response after logout/account invalidation', async () => {
    let finish!: (response: Response) => void;
    const client = new ApiClient({ fetch: async () => new Promise<Response>(resolve => { finish = resolve; }) });
    const pending = client.refresh();
    client.clearSession();
    finish(json(session));
    await expect(pending).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(client.getSession()).toBeNull();
  });

  it('maps only REST metadata and excludes local metadata and losses from PUT', () => {
    const project = createEmptyProject('project', 'team');
    project.syncMetadata = { localRevision: 2, serverVersion: 3, syncState: 'pending', lastSyncedAt: null };
    const dto = projectToUpdateDto(project, 3);
    expect(dto).toMatchObject({ expected_version: 3, active_sheet_id: 'sheet_1', schema_version: 3 });
    expect(dto).not.toHaveProperty('losses');
    expect(dto).not.toHaveProperty('syncMetadata');
    expect(dto.sheets[0]?.shiftConfig).toHaveProperty('timeUnitConfirmed');
    const restored = projectFromDto({ id: 'project', team_id: 'team', name: 'Проект', template_code: 'custom', schema_version: 3, active_sheet_id: 'sheet_1', compare_baseline_sheet_id: null, version: 4, updated_at: '2026-11-28T00:00:00Z', sheets: project.sheets, losses: [] });
    expect(restored).toMatchObject({ teamId: 'team', version: 4, activeSheetId: 'sheet_1' });
  });
});

it('discards a response body decoded after the account changed', async () => {
  let finish!: (value: unknown) => void;
  const response = new Response('{}');
  response.json = () => new Promise(resolve => { finish = resolve; });
  const client = new ApiClient({ fetch: async () => response });
  client.setSession(session);
  const pending = client.request('/projects/old-owner');
  while (!finish) await Promise.resolve();
  client.clearSession(); finish({ privateData: 'old-account' });
  await expect(pending).rejects.toMatchObject({ kind: 'unauthorized' });
});
