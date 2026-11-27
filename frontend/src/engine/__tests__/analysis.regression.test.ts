import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessNode, ProcessSheet } from '../../types/domain';
import { analyzeSheet, proposeOptimizations } from '../index';

function groupedLine(): ProcessSheet {
  const sheet = createEmptySheet('analysis-regression');
  sheet.nodes[0]!.stockQty = 10;
  sheet.shiftConfig.timeUnitConfirmed = true;
  const operation = sheet.nodes[1]!;
  sheet.groups = ['a', 'b', 'c'].map((id) => ({ id, code: id, title: id, kind: 'workstation',
    x: 0, y: 0, w: 100, h: 100, staff: 1, executionMode: 'serial', tableCostRub: 0,
    equipmentCostRub: 0, areaSqm: 0, locked: false }));
  const steps: ProcessNode[] = [
    { ...operation, kind: 'step', id: 'a1', stationGroupId: 'a', stepNo: 1, timeValue: 20 },
    { ...operation, kind: 'step', id: 'b1', stationGroupId: 'b', stepNo: 1, timeValue: 90 },
    { ...operation, kind: 'step', id: 'b2', stationGroupId: 'b', stepNo: 2, timeValue: 90 },
    { ...operation, kind: 'step', id: 'c1', stationGroupId: 'c', stepNo: 1, timeValue: 20 },
  ];
  sheet.nodes = [sheet.nodes[0]!, ...steps, sheet.nodes[2]!];
  sheet.edges = [
    { ...sheet.edges[0]!, id: 'source-a', to: 'a', timeValue: 0 },
    { ...sheet.edges[0]!, id: 'a-b', from: 'a', to: 'b', timeValue: 0, batchSize: 2 },
    { ...sheet.edges[0]!, id: 'b-c', from: 'b', to: 'c', timeValue: 0, batchSize: 2 },
    { ...sheet.edges[1]!, id: 'c-output', from: 'c', timeValue: 0 },
  ];
  return sheet;
}

describe('analysis and optimization contract regressions', () => {
  it('keeps the DES scenario available when manual observations are invalid', () => {
    const sheet = createEmptySheet('invalid-manual');
    sheet.nodes[0]!.stockQty = 3;
    sheet.shiftConfig.marksMode = 'manual';
    sheet.manualMarks = [
      { minute: 20, plan: 10, fact: 1, reason: '' },
      { minute: 20, plan: 10, fact: 2, reason: '' },
    ];

    const result = analyzeSheet(sheet);

    expect(result.simulation?.goodOutput).toBe(3);
    expect(result.effectiveValidOutput).toBeNull();
    expect(result.outputStatus).toBe('INCOMPLETE_MANUAL_DATA');
  });

  it('reports invalid graph status before incomplete manual output status', () => {
    const sheet = createEmptySheet('invalid-graph-manual');
    sheet.shiftConfig.marksMode = 'manual';
    sheet.edges.push({ ...sheet.edges[0]!, id: 'cycle', from: sheet.nodes[1]!.id, to: sheet.nodes[0]!.id });

    expect(analyzeSheet(sheet).outputStatus).toBe('INVALID_GRAPH');
  });

  it('does not optimize a batch declared only on an excluded reference edge', () => {
    const sheet = createEmptySheet('reference-batch');
    sheet.nodes[0]!.stockQty = 3;
    sheet.shiftConfig.timeUnitConfirmed = true;
    sheet.nodes.push({ ...sheet.nodes[1]!, id: 'ref', kind: 'ref', refSheetId: 'other' });
    sheet.edges.push({ ...sheet.edges[0]!, id: 'navigation', to: 'ref', batchSize: 17 });

    const proposal = proposeOptimizations(sheet).find((item) => item.id === 'pei_batch_1')!;

    expect(proposal.applicable).toBe(false);
    expect(proposal.proposedSheet.edges.find((edge) => edge.id === 'navigation')?.batchSize).toBe(17);
  });

  it('selects the lower-VPP candidate when rebalancing candidates tie on bottleneck load', () => {
    const sheet = groupedLine();
    const proposals = proposeOptimizations(sheet);
    const selected = proposals.find((item) => item.id === 'rebalance_bottleneck')!;
    const alternate = structuredClone(sheet);
    alternate.nodes.find((node) => node.id === 'b2')!.stationGroupId = 'c';
    alternate.nodes.find((node) => node.id === 'b2')!.stepNo = 1;
    alternate.nodes.find((node) => node.id === 'c1')!.stepNo = 2;
    const alternateAnalysis = analyzeSheet(alternate);

    expect(alternateAnalysis.bottleneck.loadPct).toBe(selected.after.bottleneckLoadPct);
    expect(alternateAnalysis.simulatedVppSec).toBe(330);
    expect(selected.after.simulatedVppSec).toBe(alternateAnalysis.simulatedVppSec);
    expect(selected.movedSteps[0]?.stepId).toBe('b2');
  });
});
