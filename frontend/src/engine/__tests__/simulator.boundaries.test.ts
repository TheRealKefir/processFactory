import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import { runDiscreteSimulation, SimulationInputError } from '../simulator';
import { validateAndNormalizeSheet } from '../validator';

describe('independent review boundary regressions', () => {
  it.each([{ horizon: 5, minutes: [] }, { horizon: 120, minutes: [2] },
    { horizon: 121, minutes: [2] }, { horizon: 240, minutes: [2, 4] }])(
    'never invents future automatic observations after horizon $horizon', ({ horizon, minutes }) => {
      const sheet = createEmptySheet('horizon'); sheet.nodes[0]!.stockQty = 1;
      const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
      const run = runDiscreteSimulation(graph, sheet, { horizonSec: horizon });
      expect(run.marks.map((mark) => mark.minute)).toEqual(minutes);
      expect(run.marks.every((mark) => mark.minute * 60 <= horizon)).toBe(true);
    });

  it('retains explicit manual observations as facts separate from a short forecast horizon', () => {
    const sheet = createEmptySheet('manual'); sheet.nodes[0]!.stockQty = 1;
    sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = [{ minute: 20, plan: 10, fact: 8, reason: 'Фактический замер' }];
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    const run = runDiscreteSimulation(graph, sheet, { horizonSec: 5 });
    expect(run.simulation.rawOutput).toBe(0);
    expect(run.marks).toEqual([{ ...sheet.manualMarks[0]!, deviation: -2 }]);
  });

  it('refuses excessive full-graph scan work deterministically before returning partial success', () => {
    const sheet = createEmptySheet('large'); sheet.nodes[0]!.stockQty = 1;
    const operation = sheet.nodes[1]!; const output = sheet.nodes[2]!;
    sheet.nodes = [sheet.nodes[0]!, ...Array.from({ length: 2000 }, (_, index) => ({ ...operation,
      id: `op_${index}`, timeValue: 0 })), output];
    const edge = sheet.edges[0]!;
    sheet.edges = sheet.nodes.slice(1).map((node, index) => ({ ...edge, id: `edge_${index}`,
      from: sheet.nodes[index]!.id, to: node.id, timeValue: 0 }));
    const graph = validateAndNormalizeSheet(sheet).normalizedGraph;
    const run = () => {
      try { runDiscreteSimulation(graph, sheet); return null; }
      catch (error) {
        expect(error).toBeInstanceOf(SimulationInputError);
        return (error as SimulationInputError).diagnostics;
      }
    };
    const rejected = run();
    expect(rejected).toMatchObject([{ code: 'SIMULATION_LIMIT_EXCEEDED', severity: 'error' }]);
    expect(rejected?.[0]!.messageRu).toMatch(/вычислительной работы/);
    expect(run()).toEqual(rejected);
  });
});
