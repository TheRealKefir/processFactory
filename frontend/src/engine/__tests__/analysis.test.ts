import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import { CURRENT_ENGINE_VERSION } from '../../types/domain';
import { ApiClient } from '../../api/client';
import { localAcceptance } from '../../features/metrics/model';

async function engine() {
  const module = await import('../index').catch(() => null);
  expect(module, 'public engine entry point must exist').not.toBeNull();
  return module!;
}

function supplied() {
  const sheet = createEmptySheet('analysis');
  sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.nodes[0]!.stockQty = 3;
  return sheet;
}

function finite(value: unknown): void {
  if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
  else if (value && typeof value === 'object') Object.values(value).forEach(finite);
}

describe('public sheet analysis', () => {
  it('composes real DES, metrics, finance and metadata without mutating input', async () => {
    const sheet = supplied(); const before = structuredClone(sheet);
    const result = (await engine()).analyzeSheet(sheet, '2026-11-28T00:00:00Z');
    expect(result).toMatchObject({ isValid: true, effectiveValidOutput: 3, outputStatus: 'OK',
      simulatedValidOutput: 3, simulatedRawOutput: 3, simulatedVppSec: 64,
      criticalPathLowerBoundSec: 64, taktStatus: 'WITHIN_TAKT',
      calculationMetadata: { engineVersion: CURRENT_ENGINE_VERSION, schemaVersion: 3,
        calculatedAt: '2026-11-28T00:00:00Z', isProvisional: true } });
    expect(result.marks.at(-1)!.fact).toBe(3);
    expect(result.finance.revenueRub).toBe(210000);
    expect(result.finance.unitCostRub).not.toBeNull();
    expect(result.personnel.totalBusyPersonSec).toBe(180);
    expect(result.stationMetrics[0]!.loadPct).toBe(50);
    expect(result.calculationMetadata.inputHash).toMatch(/^[a-f0-9]{64}$/);
    expect(sheet).toEqual(before); finite(result);
  });

  it('reports unsupported unspecified supply instead of inventing target stock or zero output', async () => {
    const sheet = supplied(); delete sheet.nodes[0]!.stockQty;
    const result = (await engine()).analyzeSheet(sheet);
    expect(result.simulation).toBeNull(); expect(result.effectiveValidOutput).toBeNull();
    expect(result.outputStatus).toBe('OK');
    expect(result.errors.some((d) => d.code === 'SIMULATION_INPUT_UNSUPPORTED')).toBe(true);
    expect(result.finance).toMatchObject({ unitCostRub: null, divisionByZero: false });
    expect(result.personnel.personnelIdlePct).toBeNull();
    expect(result.calculationMetadata.calculatedAt).toBe(''); finite(result);
  });

  it('does not upload or officially accept a valid graph whose DES prediction is unavailable', async () => {
    const sheet = supplied(); delete sheet.nodes[0]!.stockQty;
    const result = (await engine()).analyzeSheet(sheet);
    expect(result.outputStatus).toBe('OK');
    expect(result.isValid).toBe(false);
    expect(result.simulation).toBeNull();
    expect(result.effectiveValidOutput).toBeNull();
    expect(result.errors.some((item) => item.code === 'SIMULATION_INPUT_UNSUPPORTED')).toBe(true);
    expect(localAcceptance(sheet, result, false).every((criterion) => criterion.passed)).toBe(false);
    let requests = 0;
    const client = new ApiClient({ fetch: async () => {
      requests++;
      return new Response('{}', { status: 201, headers: { 'Content-Type': 'application/json' } });
    } });
    const officiallyAccept = async () => {
      const run = await client.createRun('project', sheet, result, 1);
      return client.checkAcceptance('project', run.id, sheet.id);
    };
    await expect(officiallyAccept()).rejects.toBeInstanceOf(Error);
    expect(requests).toBe(0);
  });

  it('keeps manual fact separate from prediction and refuses incomplete manual data', async () => {
    const sheet = supplied(); sheet.shiftConfig.marksMode = 'manual';
    const api = await engine();
    const incomplete = api.analyzeSheet(sheet);
    expect(incomplete).toMatchObject({ effectiveValidOutput: null, outputStatus: 'INCOMPLETE_MANUAL_DATA' });
    expect(incomplete.simulation?.goodOutput).toBe(3);
    sheet.manualMarks = sheet.shiftConfig.controlMarkMinutes!.map((minute) => ({ minute, plan: minute / 2, fact: 5, reason: '' }));
    const result = api.analyzeSheet(sheet);
    expect(result).toMatchObject({ effectiveValidOutput: 5, simulatedValidOutput: 3, outputStatus: 'OK' });
    expect(result.finance.revenueRub).toBe(350000);
    expect(result.bzp.qualityYieldPct).toBeNull();
  });

  it('does not combine manual good output with predicted defect counts for material cost', async () => {
    const sheet = supplied(); sheet.shiftConfig.marksMode = 'manual'; sheet.shiftConfig.qualityYieldPct = 0;
    sheet.manualMarks = sheet.shiftConfig.controlMarkMinutes!.map((minute) => ({ minute, plan: minute / 2, fact: 1, reason: '' }));
    sheet.shiftConfig.defectUnits = 2;
    const result = (await engine()).analyzeSheet(sheet);
    expect(result.simulation?.defectUnits).toBe(3);
    expect(result.finance.breakdown.materialsConsumedRub).toBe(45000);
  });

  it('test-zero mode preserves scenario output but gives a truthful div/0 result', async () => {
    const sheet = supplied(); sheet.testDivZeroMode = true;
    const result = (await engine()).analyzeSheet(sheet);
    expect(result.simulation?.goodOutput).toBe(3);
    expect(result.effectiveValidOutput).toBe(0);
    expect(result.finance).toMatchObject({ unitCostRub: null, divisionByZero: true });
    expect(result.validation.some((d) => d.code === 'DIVISION_BY_ZERO')).toBe(true); finite(result);
  });

  it('retains unconfirmed takt gate even when simulation can run', async () => {
    const sheet = supplied(); sheet.shiftConfig.timeUnitConfirmed = false;
    const result = (await engine()).analyzeSheet(sheet);
    expect(result.simulation?.goodOutput).toBe(3);
    expect(result.taktStatus).toBe('UNCONFIRMED_UNITS');
    expect(result.stationMetrics[0]!.loadPct).toBeNull();
  });

  it.each(['cycle', 'missing time', 'invalid finance', 'invalid WIP'] as const)('returns diagnostics for %s without exceptions or input loss', async (kind) => {
    const sheet = supplied();
    if (kind === 'cycle') sheet.edges.push({ ...sheet.edges[0]!, id: 'back', from: sheet.nodes[1]!.id, to: sheet.nodes[0]!.id });
    if (kind === 'missing time') sheet.nodes[1]!.timeValue = null;
    if (kind === 'invalid finance') sheet.finance.operatorWageRub = NaN;
    if (kind === 'invalid WIP') sheet.nzpItems.push({ id: 'bad', name: 'Деталь', priceRub: 1, qtyStart: 0, qtyEnd: -1, isFastener: false });
    const before = structuredClone(sheet);
    const result = (await engine()).analyzeSheet(sheet);
    expect(result.isValid).toBe(false); expect(result.errors.length).toBeGreaterThan(0);
    expect(sheet).toEqual(before); finite(result);
    if (kind === 'invalid finance') {
      expect(result.finance.costScopeLabelRu).toMatch(/не рассчитан/i);
      expect(result.finance.unitCostRub).toBeNull();
    }
  });
});
