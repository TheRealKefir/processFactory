import { describe, expect, it } from 'vitest';
import { ApiClient } from '../client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { numberFromWire } from '../dto';

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const project = createEmptyProject('p', 'team');
const detail = { id: 'p', team_id: 'team', name: project.name, template_code: 'custom', schema_version: 3,
  active_sheet_id: project.activeSheetId, compare_baseline_sheet_id: null, version: 1,
  updated_at: '2026-11-28T00:00:00Z', created_at: '2026-11-28T00:00:00Z', sheets_count: 1,
  sheets: project.sheets, losses: [] };
const page = <T>(items: T[]) => ({ items, total: items.length, limit: 20, offset: 0 });

describe('application endpoint transport', () => {
  it('lists, creates, imports and deletes projects using strict REST DTOs', async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const client = new ApiClient({ fetch: async (url, init) => {
      requests.push({ url: String(url), init });
      return init?.method === 'DELETE' ? new Response(null, { status: 204 })
        : init?.method === 'POST' ? json(detail, 201) : json(page([detail]));
    } });
    expect((await client.listProjects({ limit: 20, offset: 0 })).items[0]?.name).toBe(project.name);
    expect((await client.createProject('Пустой')).sheets).toEqual(project.sheets);
    const imported = { ...project, syncMetadata: { localRevision: 1, serverVersion: 1,
      syncState: 'pending' as const, lastSyncedAt: null } };
    await client.createProject('Импорт', imported);
    await client.deleteProject('p');
    expect(requests[0]?.url).toBe('/api/projects?limit=20&offset=0');
    expect(JSON.parse(String(requests[1]?.init?.body))).toEqual({ name: 'Пустой', source: 'empty' });
    const importedBody = JSON.parse(String(requests[2]?.init?.body));
    expect(importedBody.source).toBe('import');
    expect(importedBody.initial_document).not.toHaveProperty('syncMetadata');
    expect(importedBody.initial_document.sheets).toEqual(project.sheets);
    expect(requests[3]).toMatchObject({ url: '/api/projects/p', init: { method: 'DELETE' } });
  });

  it('supports empty templates and one-time invite creation, listing and revocation', async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const invite = { id: 'invite', team_id: 'team', role: 'analyst', max_uses: 2, used_count: 0,
      expires_at: '2026-11-29T00:00:00Z', revoked_at: null, created_at: '2026-11-28T00:00:00Z' };
    const client = new ApiClient({ fetch: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).endsWith('/templates')) return json({ items: [] });
      if (init?.method === 'POST') return json({ ...invite, invite_code: 'single-use-code' }, 201);
      if (init?.method === 'DELETE') return new Response(null, { status: 204 });
      return json(page([invite]));
    } });
    expect(await client.listTemplates()).toEqual({ items: [] });
    expect((await client.createInvite('team', 'analyst', 48, 2)).invite_code).toBe('single-use-code');
    expect((await client.listInvites('team')).items[0]?.role).toBe('analyst');
    await client.revokeInvite('team', 'invite');
    expect(JSON.parse(String(requests[1]?.init?.body))).toEqual({ role: 'analyst', expires_in_hours: 48, max_uses: 2 });
    expect(requests[3]).toMatchObject({ url: '/api/teams/team/invites/invite', init: { method: 'DELETE' } });
  });

  it('lists runs and saves an audited acceptance check by immutable run id', async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const run = { id: 'run', project_id: 'p', sheet_key: 'sheet_1', project_version: 1,
      engine_version: '2.0.0', schema_version: 2, input_hash: 'a'.repeat(64), valid_output: '1.5', raw_output: 2,
      vpp_min: '0.166666666666666667', unit_cost_rub: '123.45', division_by_zero: false, created_at: detail.created_at };
    const check = { id: 'check', project_id: 'p', run_id: 'run', sheet_key: 'sheet_1', document_version: 1,
      passed: false, criteria: { output_ok: false, actual_output: '1.5', target_output: 10, output_deviation: '-8.5',
        vpp_ok: true, actual_vpp_min: run.vpp_min, vpp_limit_min: '10.00', vpp_deviation_min: '-9.833333333333333333',
        time_unit_confirmed_ok: true, no_div_zero_ok: true }, checked_by_user_id: 'u', created_at: detail.created_at };
    const client = new ApiClient({ fetch: async (url, init) => {
      requests.push({ url: String(url), init });
      if (String(url).includes('/runs')) return json(page([run]));
      return init?.method === 'POST' ? json(check, 201) : json(page([check]));
    } });
    expect((await client.listRuns('p', { sheetId: 'sheet_1' })).items[0]?.valid_output).toBe('1.5');
    expect((await client.checkAcceptance('p', 'run', 'sheet_1')).criteria.actual_output).toBe('1.5');
    expect((await client.listAcceptanceChecks('p')).items[0]?.id).toBe('check');
    expect(requests[0]?.url).toBe('/api/projects/p/runs?sheet_key=sheet_1');
    expect(JSON.parse(String(requests[1]?.init?.body))).toEqual({ run_id: 'run', sheet_key: 'sheet_1' });
  });

  it.each([{}, null, { items: [], total: -1, limit: 20, offset: 0 }])('rejects malformed project list response (%s)', async payload => {
    const client = new ApiClient({ fetch: async () => json(payload) });
    await expect(client.listProjects()).rejects.toMatchObject({ kind: 'invalid-response' });
  });

  it('uploads a complete real analysis without rounding fractional output, WIP or VPP and reads its immutable snapshot', async () => {
    const sheet = structuredClone(project.sheets[0]!);
    sheet.nodes[0]!.stockQty = 3;
    sheet.shiftConfig.timeUnitConfirmed = true;
    sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = sheet.shiftConfig.controlMarkMinutes!.map(minute => ({ minute, plan: minute / 2, fact: 1.5, reason: '' }));
    sheet.nzpItems = [{ id: 'nzp', name: 'Деталь', priceRub: 10, qtyStart: 0, qtyEnd: 0.25, isFastener: false }];
    const analysis = analyzeSheet(sheet, '2026-11-28T00:00:00Z');
    expect(analysis.isValid).toBe(true);
    let saved: Record<string, unknown> | undefined;
    let response: unknown;
    const client = new ApiClient({ fetch: async (_url, init) => {
      if (init?.method === 'POST') {
        saved = JSON.parse(String(init.body)) as Record<string, unknown>;
        response = { ...saved, id: 'run', project_id: 'p', created_by_user_id: 'u', created_at: detail.created_at,
          valid_output: '1.5', nzp_qty: '0.25', vpp_min: String(saved.vpp_min) };
      }
      return json(response);
    } });
    const run = await client.createRun('p', sheet, analysis, 7);
    expect(saved).toMatchObject({ sheet_key: 'sheet_1', project_version: 7, schema_version: 3,
      valid_output: 1.5, raw_output: 3, nzp_qty: 0.25, vpp_min: 64 / 60,
      input_hash: analysis.calculationMetadata.inputHash, input_snapshot: sheet, summary: { ...analysis, simulation: { ...analysis.simulation, edgeBufferHistory: { timelineVersion: 1, source: 'simulation', status: 'not_recorded', final: analysis.simulation!.edgeBufferHistory!.final } } } });
    expect(numberFromWire(run.valid_output)).toBe(1.5);
    expect(numberFromWire(run.nzp_qty)).toBe(0.25);
    expect((await client.getRun('p', 'run')).input_snapshot).toEqual(sheet);
    expect(sheet.manualMarks.at(-1)?.fact).toBe(1.5);
  });

  it('rejects a stale analysis before saving a different input snapshot', async () => {
    const sheet = structuredClone(project.sheets[0]!); sheet.nodes[0]!.stockQty = 3;
    const analysis = analyzeSheet(sheet); sheet.shiftConfig.targetOutput = 20;
    let sent = false;
    const client = new ApiClient({ fetch: async () => { sent = true; return json({}); } });
    await expect(client.createRun('p', sheet, analysis, 1)).rejects.toThrow(/изменил/i);
    expect(sent).toBe(false);
  });

  it.each(['', 'NaN', 'Infinity', '1,5', NaN])('does not turn invalid decimal wire data into a displayed number (%s)', value => {
    expect(() => numberFromWire(value)).toThrow();
    expect(numberFromWire(null)).toBeNull();
  });
});
