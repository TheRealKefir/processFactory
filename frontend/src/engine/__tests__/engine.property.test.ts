import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessSheet } from '../../types/domain';

function finite(value: unknown): void {
  if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
  else if (value && typeof value === 'object') Object.values(value).forEach(finite);
}

function dag(times: number[], quantities: number, extraEdges: boolean[]): ProcessSheet {
  const sheet = createEmptySheet('property'); sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.shiftConfig.durationMin = 2; sheet.shiftConfig.controlMarkMinutes = [2];
  sheet.nodes[0]!.stockQty = quantities;
  const operation = sheet.nodes[1]!; const output = sheet.nodes[2]!;
  sheet.nodes = [sheet.nodes[0]!, ...times.map((timeValue, i) => ({ ...operation, id: `op_${i}`, timeValue })), output];
  const ids = sheet.nodes.map((node) => node.id);
  const edge = sheet.edges[0]!;
  sheet.edges = ids.slice(1).map((id, i) => ({ ...edge, id: `e_${i}`, from: ids[i]!, to: id, timeValue: i % 3 }));
  for (let i = 0; i + 2 < ids.length; i++) if (extraEdges[i]) sheet.edges.push({ ...edge, id: `branch_${i}`, from: ids[i]!, to: ids[i + 2]!, timeValue: 1 });
  return sheet;
}

describe('full analysis property checks', () => {
  it('is deterministic and finite on 125 generated DAGs without input mutations', async () => {
    const module = await import('../index').catch(() => null);
    expect(module, 'public engine entry point must exist').not.toBeNull();
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 40 }), { minLength: 1, maxLength: 5 }),
      fc.integer({ min: 0, max: 8 }), fc.array(fc.boolean(), { maxLength: 7 }), (times, supply, branches) => {
        const sheet = dag(times, supply, branches); const before = structuredClone(sheet);
        const first = module!.analyzeSheet(sheet); const second = module!.analyzeSheet(sheet);
        expect(first).toEqual(second); expect(sheet).toEqual(before); expect(first.isValid).toBe(true);
        expect(first.simulation).not.toBeNull(); expect(first.effectiveValidOutput).not.toBeNull();
        expect(first.simulation!.rawOutput).toBe(first.simulation!.goodOutput + first.simulation!.defectUnits + first.simulation!.reworkUnits);
        finite(first);
      }), { numRuns: 125, seed: 20261128 });
  });
});
