import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../client';
import { encodeRun, runToDto } from '../runDto';
import { analyzeSheet } from '../../engine';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { EdgeBufferHistory } from '../../types/domain';

afterEach(() => vi.restoreAllMocks());
function setup() {
  const sheet = createEmptySheet('sheet');
  sheet.nodes[0]!.stockQty = 3;
  sheet.shiftConfig.timeUnitConfirmed = true;
  const analysis = analyzeSheet(sheet, '2026-12-01T00:00:00Z');
  expect(analysis.isValid).toBe(true);
  return { sheet, analysis };
}
const final = [{ edgeId: 'e1', readyQty: 1, inTransitQty: 2, receivedQty: 3 }];
function history(status: 'available' | 'limit_exceeded' | 'not_recorded'): EdgeBufferHistory {
  return status === 'available'
    ? { timelineVersion: 1, source: 'simulation', status, initial: final, final,
      changes: [{ ...final[0]!, timeSec: 2, observationSequence: 0, cause: 'release' }] }
    : { timelineVersion: 1, source: 'simulation', status, final };
}

describe('compact immutable run buffer history', () => {
  it.each(['available', 'limit_exceeded', 'not_recorded'] as const)('persists only exact final for %s without mutating live analysis', status => {
    const { sheet, analysis } = setup();
    analysis.simulation!.edgeBufferHistory = history(status);
    const before = structuredClone(analysis);
    const dto = runToDto(sheet, analysis, 1);
    expect(dto.summary).toEqual({ ...analysis, simulation: { ...analysis.simulation,
      edgeBufferHistory: { timelineVersion: 1, source: 'simulation', status: 'not_recorded', final } } });
    expect(analysis).toEqual(before);
    const saved = dto.summary as typeof analysis;
    saved.simulation!.edgeBufferHistory!.final[0]!.readyQty = 100;
    expect(analysis.simulation!.edgeBufferHistory!.final[0]!.readyQty).toBe(1);
  });
  it('projects before cloning a large live timeline and keeps encoded payload below the existing API limit', () => {
    const { sheet, analysis } = setup();
    const live = history('available');
    if (live.status !== 'available') throw new Error('fixture');
    live.changes = Array.from({ length: 200_000 }, (_, observationSequence) => ({ ...final[0]!, timeSec: 2, observationSequence, cause: 'release' as const }));
    analysis.simulation!.edgeBufferHistory = live;
    const clone = globalThis.structuredClone;
    const containsTimeline = (value: unknown): boolean => Boolean(value && typeof value === 'object'
      && (value === live || value === live.changes || Object.values(value).some(containsTimeline)));
    vi.spyOn(globalThis, 'structuredClone').mockImplementation(value => {
      if (containsTimeline(value)) throw new Error('Live timeline must be projected before deep clone');
      return clone(value);
    });
    const encoded = encodeRun(runToDto(sheet, analysis, 1));
    expect(new TextEncoder().encode(encoded).byteLength).toBeLessThan(2_000_000);
    expect(encoded).not.toContain('observationSequence');
    expect(live.changes).toHaveLength(200_000);
  });
  it('does not invent history for an analysis that has no recorded timeline', () => {
    const { sheet, analysis } = setup();
    delete analysis.simulation!.edgeBufferHistory;
    expect((runToDto(sheet, analysis, 1).summary as typeof analysis).simulation).not.toHaveProperty('edgeBufferHistory');
  });
  it.each([false, true])('reads an immutable historic run with recorded-final=%s without rehashing or rewriting its version', async recordedFinal => {
    const { sheet, analysis } = setup();
    const oldSummary = structuredClone(analysis);
    oldSummary.calculationMetadata.engineVersion = '2.0.0-provisional';
    oldSummary.calculationMetadata.inputHash = 'a'.repeat(64);
    if (recordedFinal) oldSummary.simulation!.edgeBufferHistory = history('not_recorded');
    else delete oldSummary.simulation!.edgeBufferHistory;
    const old = { ...runToDto(sheet, analysis, 1), engine_version: '2.0.0-provisional', input_hash: 'a'.repeat(64),
      summary: oldSummary, id: 'historic', project_id: 'p', created_by_user_id: 'u', created_at: '2026-11-28T00:00:00Z' };
    const before = structuredClone(old);
    const api = new ApiClient({ fetch: async () => new Response(JSON.stringify(old), { status: 200 }) });
    expect(await api.getRun('p', 'historic')).toEqual(before);
    expect(old).toEqual(before);
  });
});
