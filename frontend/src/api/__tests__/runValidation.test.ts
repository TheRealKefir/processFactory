import { describe, expect, it } from 'vitest';
import { ApiClient } from '../client';
import { numberFromWire } from '../dto';
import { createEmptySheet } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { computeInputHash } from '../../engine/hash';
import type { ProcessSheet, SheetAnalysisResult } from '../../types/domain';

function suppliedSheet(supply = 3): ProcessSheet {
  const sheet = createEmptySheet('sheet');
  sheet.nodes[0]!.stockQty = supply;
  sheet.shiftConfig.timeUnitConfirmed = true;
  return sheet;
}

function transport() {
  const bodies: Record<string, unknown>[] = [];
  const client = new ApiClient({ fetch: async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    bodies.push(body);
    return new Response(JSON.stringify({ ...body, id: 'run', project_id: 'project',
      created_by_user_id: 'user', created_at: '2026-11-28T00:00:00Z' }), { status: 201 });
  } });
  return { client, bodies };
}

describe('run upload validation boundary', () => {
  it.each(['unsupported supply', 'incomplete manual marks', 'graph errors'] as const)(
    'rejects real %s analysis before transport even when the caller bypasses UI gating', async problem => {
      const sheet = suppliedSheet();
      if (problem === 'unsupported supply') delete sheet.nodes[0]!.stockQty;
      if (problem === 'incomplete manual marks') sheet.shiftConfig.marksMode = 'manual';
      if (problem === 'graph errors') sheet.edges.push({ ...sheet.edges[0]!, id: 'cycle',
        from: sheet.nodes[1]!.id, to: sheet.nodes[0]!.id });
      const analysis = analyzeSheet(sheet);
      const before = structuredClone({ sheet, analysis });
      const { client, bodies } = transport();
      await expect(client.createRun('project', sheet, analysis, 1)).rejects.toMatchObject({
        name: 'RunValidationError', kind: 'validation', code: 'RUN_ANALYSIS_INVALID',
      });
      expect(bodies).toEqual([]);
      expect({ sheet, analysis }).toEqual(before);
    },
  );

  it.each([
    ['isValid false', (analysis: SheetAnalysisResult) => { analysis.isValid = false; }],
    ['missing simulation', (analysis: SheetAnalysisResult) => { analysis.simulation = null; }],
    ['non-OK output status', (analysis: SheetAnalysisResult) => { analysis.outputStatus = 'INVALID_GRAPH'; }],
    ['explicit errors', (analysis: SheetAnalysisResult) => { analysis.errors.push({ code: 'MISSING_TIME_VALUE',
      severity: 'error', messageRu: 'Не задано время.', fieldPath: 'nodes', entityIds: [] }); }],
  ] as const)('rejects inconsistent analysis with %s instead of saving apparent numeric success', async (_label, corrupt) => {
    const sheet = suppliedSheet(), analysis = analyzeSheet(sheet);
    expect(analysis.isValid).toBe(true);
    corrupt(analysis);
    const { client, bodies } = transport();
    await expect(client.createRun('project', sheet, analysis, 1)).rejects.toMatchObject({
      name: 'RunValidationError', kind: 'validation', code: 'RUN_ANALYSIS_INVALID',
    });
    expect(bodies).toEqual([]);
  });

  it.each([null, NaN, Infinity, -1])('rejects an unknown or invalid effective output (%s) before transport', async output => {
    const sheet = suppliedSheet(), analysis = analyzeSheet(sheet);
    analysis.effectiveValidOutput = output;
    const { client, bodies } = transport();
    await expect(client.createRun('project', sheet, analysis, 1)).rejects.toMatchObject({
      name: 'RunValidationError', kind: 'validation', code: 'RUN_OUTPUT_UNAVAILABLE',
    });
    expect(bodies).toEqual([]);
  });

  it('reports stale inputs as a typed validation error before transport', async () => {
    const sheet = suppliedSheet(), analysis = analyzeSheet(sheet);
    sheet.shiftConfig.targetOutput += 1;
    const { client, bodies } = transport();
    await expect(client.createRun('project', sheet, analysis, 1)).rejects.toMatchObject({
      name: 'RunValidationError', kind: 'validation', code: 'RUN_ANALYSIS_STALE',
    });
    expect(bodies).toEqual([]);
  });

  it.each(['engine', 'analysis schema', 'sheet schema', 'matched legacy schema'] as const)('rejects a stale %s version even with the current hash before transport', async version => {
    const sheet = suppliedSheet(), analysis = analyzeSheet(sheet);
    if (version === 'engine') analysis.calculationMetadata.engineVersion = '2.0.0-provisional';
    if (version === 'analysis schema') analysis.calculationMetadata.schemaVersion = 1;
    if (version === 'sheet schema') sheet.schemaVersion = 1;
    if (version === 'matched legacy schema') { sheet.schemaVersion = 1; analysis.calculationMetadata.schemaVersion = 1; }
    analysis.calculationMetadata.inputHash = computeInputHash(sheet);
    const { client, bodies } = transport();
    await expect(client.createRun('project', sheet, analysis, 1)).rejects.toMatchObject({
      name: 'RunValidationError', kind: 'validation', code: 'RUN_ANALYSIS_STALE',
    });
    expect(bodies).toEqual([]);
  });

  it.each(['actual zero', 'test zero'] as const)('saves a valid %s without treating zero as unknown', async mode => {
    const sheet = suppliedSheet(mode === 'actual zero' ? 0 : 3);
    sheet.testDivZeroMode = mode === 'test zero';
    const analysis = analyzeSheet(sheet);
    expect(analysis.isValid).toBe(true);
    const { client, bodies } = transport();
    expect((await client.createRun('project', sheet, analysis, 1)).valid_output).toBe(0);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ valid_output: 0, unit_cost_rub: null, division_by_zero: true });
    expect(analysis.simulation?.goodOutput).toBe(mode === 'actual zero' ? 0 : 3);
  });
});

it.each([['0E-18', 0], ['1E-7', 0.0000001], ['-2.5E+3', -2500]] as const)(
  'reads valid Decimal exponent wire value %s as %s', (wire, expected) => {
    expect(numberFromWire(wire)).toBe(expected);
  },
);
