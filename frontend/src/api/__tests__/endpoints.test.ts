import { describe, expect, it } from 'vitest';
import { ApiClient } from '../client';
import type { LossCase8D } from '../../types/domain';
import { createEmptyProject } from '../../data/defaultConfigs';
const loss: LossCase8D = { id: 'loss', sheetId: 'sheet_1', nodeOrEdgeId: 'node', nodeTitle: 'Узел', mudaType: 'Ожидание', observation: 'Ожидание', whys: [], rootWhyIndex: -1, ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' }, d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft', version: 3, updatedAt: '2026-11-28T00:00:00Z' };
const project = createEmptyProject('p', 'team');
const detail = { id: 'p', team_id: 'team', name: 'Проект', template_code: 'custom', schema_version: 3, active_sheet_id: 'sheet_1', compare_baseline_sheet_id: null, version: 4, updated_at: '2026-11-28T00:00:00Z', sheets: project.sheets, losses: [loss] };
const lossDto = { id: loss.id, project_id: 'p', sheet_key: 'sheet_1', node_or_edge_id: 'node', node_title: 'Узел', muda_type: loss.mudaType, observation: loss.observation,
  analysis: { whys: [], rootWhyIndex: -1, ishikawa6M: loss.ishikawa6M, d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '' }, status: 'draft', version: 3, updated_at: loss.updatedAt };
const json = (value: unknown) => new Response(JSON.stringify(value));

describe('wire endpoint contracts', () => {
  it('decodes project detail losses in canonical camelCase and strips local metadata on PUT', async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const client = new ApiClient({ fetch: async (url, init) => { requests.push({ url: String(url), init }); return json(detail); } });
    expect((await client.getProject('p')).losses).toEqual([loss]);
    await client.updateProject({ ...project, losses: [loss] }, 3, 'retry-key');
    const request = requests[1]!;
    expect(request.url).toBe('/api/projects/p'); expect(request.init?.method).toBe('PUT');
    const body = JSON.parse(String(request.init?.body));
    expect(body.expected_version).toBe(3); expect(body).not.toHaveProperty('losses');
    expect(body).not.toHaveProperty('syncMetadata');
    expect(new Headers(request.init?.headers).get('Idempotency-Key')).toBe('retry-key');
  });

  it('maps independent 8D create/update/delete routes without polluting their strict write DTOs', async () => {
    const requests: { url: string; init?: RequestInit }[] = [];
    const client = new ApiClient({ fetch: async (url, init) => {
      requests.push({ url: String(url), init }); return init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json(lossDto);
    } });
    expect(await client.saveLoss('p', loss, null)).toEqual(loss);
    expect(await client.saveLoss('p', loss, 2)).toEqual(loss);
    await client.deleteLoss('p', 'loss');
    const create = JSON.parse(String(requests[0]?.init?.body));
    expect(create).toMatchObject({ id: 'loss', sheet_key: 'sheet_1', node_or_edge_id: 'node' });
    expect(create.analysis.rootWhyIndex).toBe(-1); expect(create).not.toHaveProperty('version');
    const update = JSON.parse(String(requests[1]?.init?.body));
    expect(update).toHaveProperty('expected_version', 2); expect(update).not.toHaveProperty('sheet_key'); expect(update).not.toHaveProperty('id');
    expect(requests.map(item => [item.url, item.init?.method])).toEqual([
      ['/api/projects/p/losses', 'POST'], ['/api/projects/p/losses/loss', 'PUT'], ['/api/projects/p/losses/loss', 'DELETE'],
    ]);
  });
});
