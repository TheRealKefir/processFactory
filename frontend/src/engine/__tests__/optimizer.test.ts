import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessNode, ProcessSheet } from '../../types/domain';

async function engine() {
  const module = await import('../index').catch(() => null);
  expect(module, 'public optimizer entry point must exist').not.toBeNull();
  return module!;
}

function grouped(): ProcessSheet {
  const sheet = createEmptySheet('optimizer'); sheet.nodes[0]!.stockQty = 10;
  sheet.shiftConfig.timeUnitConfirmed = true;
  const operation = sheet.nodes[1]!;
  sheet.groups = ['a', 'b'].map((id) => ({ id, code: id, title: id, kind: 'workstation',
    x: 0, y: 0, w: 100, h: 100, staff: 1, executionMode: 'serial', tableCostRub: 0,
    equipmentCostRub: 0, areaSqm: 0, locked: false }));
  const steps: ProcessNode[] = [
    { ...operation, kind: 'step', id: 'a1', stationGroupId: 'a', stepNo: 1, timeValue: 80 },
    { ...operation, kind: 'step', id: 'a2', stationGroupId: 'a', stepNo: 2, timeValue: 100 },
    { ...operation, kind: 'step', id: 'b1', stationGroupId: 'b', stepNo: 1, timeValue: 20 },
  ];
  sheet.nodes = [sheet.nodes[0]!, ...steps, sheet.nodes[2]!];
  sheet.edges = [{ ...sheet.edges[0]!, to: 'a', timeValue: 0 },
    { ...sheet.edges[1]!, id: 'between', from: 'a', to: 'b', timeValue: 0 },
    { ...sheet.edges[1]!, from: 'b', timeValue: 0 }];
  return sheet;
}

describe('optimization proposals', () => {
  it('previews PEI on a deep copy and applies to a caller-named new sheet', async () => {
    const sheet = grouped(); sheet.edges[1]!.batchSize = 2;
    const before = structuredClone(sheet); const api = await engine();
    const proposal = api.proposeOptimizations(sheet).find((p) => p.id === 'pei_batch_1')!;
    expect(proposal.applicable).toBe(true);
    expect(proposal.proposedSheet.edges.every((e) => e.batchSize === 1)).toBe(true);
    expect(proposal.before.effectiveValidOutput).toBe(api.analyzeSheet(sheet).effectiveValidOutput);
    expect(proposal.after.effectiveValidOutput).toBe(api.analyzeSheet(proposal.proposedSheet).effectiveValidOutput);
    expect(proposal.delta.outputDelta).toBe(proposal.after.effectiveValidOutput! - proposal.before.effectiveValidOutput!);
    expect(proposal.warningsRu.join(' ')).toMatch(/транспорт/i);
    const applied = api.applyOptimizationProposal(sheet, 'pei_batch_1', 'target', 'Целевой вариант');
    expect(applied).toMatchObject({ id: 'target', name: 'Целевой вариант' });
    expect(sheet).toEqual(before);
    applied.nodes[0]!.title = 'Изменено'; expect(sheet.nodes[0]!.title).toBe('Склад');
  });

  it('moves only the downstream boundary step and evaluates the actual balanced sheet', async () => {
    const sheet = grouped(); const before = structuredClone(sheet); const api = await engine();
    const proposal = api.proposeOptimizations(sheet).find((p) => p.id === 'rebalance_bottleneck')!;
    expect(proposal.applicable).toBe(true);
    expect(proposal.movedSteps).toMatchObject([{ stepId: 'a2', fromStationId: 'a', toStationId: 'b', durationSec: 100 }]);
    expect(proposal.proposedSheet.nodes.filter((n) => n.stationGroupId === 'b').sort((a, b) => a.stepNo! - b.stepNo!).map((n) => n.id)).toEqual(['a2', 'b1']);
    expect(proposal.before.bottleneckLoadPct).toBe(150);
    expect(proposal.after.bottleneckLoadPct).toBe(100);
    expect(api.analyzeSheet(proposal.proposedSheet).errors).toEqual([]);
    expect(sheet).toEqual(before);
  });

  it.each(['locked group', 'locked step', 'OTK', 'dependency', 'measured cycle', 'tooling', 'skill', 'branch'] as const)('refuses unsafe rebalancing with %s', async (kind) => {
    const sheet = grouped();
    if (kind === 'locked group') sheet.groups[1]!.locked = true;
    if (kind === 'locked step') sheet.nodes.find((n) => n.id === 'a2')!.locked = true;
    if (kind === 'OTK') sheet.groups[1]!.kind = 'otk';
    if (kind === 'dependency') sheet.nodes.find((n) => n.id === 'a2')!.dependsOnStepIds = ['a1'];
    if (kind === 'measured cycle') { sheet.groups[0]!.elapsedCycleSec = 180; sheet.groups[0]!.cycleTimeSource = 'measured_elapsed'; }
    if (kind === 'tooling') sheet.nodes.find((n) => n.id === 'a2')!.tooling = 'Уникальный стенд';
    if (kind === 'skill') sheet.nodes.find((n) => n.id === 'a2')!.requiredSkill = 'Специальный допуск';
    if (kind === 'branch') sheet.edges.push({ ...sheet.edges[2]!, id: 'branch', from: 'a' });
    const proposal = (await engine()).proposeOptimizations(sheet).find((p) => p.id === 'rebalance_bottleneck')!;
    expect(proposal.applicable).toBe(false); expect(proposal.movedSteps).toEqual([]);
    expect(proposal.proposedSheet).toEqual(sheet);
  });

  it('does not call unavailable predictions an applicable optimization', async () => {
    const sheet = grouped(); delete sheet.nodes[0]!.stockQty; sheet.edges[1]!.batchSize = 2;
    const api = await engine();
    expect(api.proposeOptimizations(sheet).every((p) => !p.applicable)).toBe(true);
    expect(() => api.applyOptimizationProposal(sheet, 'pei_batch_1', 'new', 'Новый')).toThrow();
    expect(() => api.applyOptimizationProposal(grouped(), 'unknown', 'new', 'Новый')).toThrow();
  });

  it.each([undefined, 'Другой контроль'])('rejects an unproven recipient quality capability (%s)', async (recipientCriterion) => {
    const sheet = grouped();
    sheet.nodes.find((node) => node.id === 'a2')!.qualityCriterion = 'Проверка момента затяжки';
    sheet.nodes.find((node) => node.id === 'b1')!.qualityCriterion = recipientCriterion;
    const before = structuredClone(sheet);
    const proposal = (await engine()).proposeOptimizations(sheet).find((item) => item.id === 'rebalance_bottleneck')!;
    expect(proposal.applicable).toBe(false);
    expect(proposal.movedSteps).toEqual([]);
    expect(proposal.proposedSheet).toEqual(before);
    expect(sheet).toEqual(before);
  });

  it('allows a quality-constrained boundary step only with the same declared recipient criterion', async () => {
    const sheet = grouped();
    sheet.nodes.find((node) => node.id === 'a2')!.qualityCriterion = 'Проверка момента затяжки';
    sheet.nodes.find((node) => node.id === 'b1')!.qualityCriterion = 'Проверка момента затяжки';
    const proposal = (await engine()).proposeOptimizations(sheet).find((item) => item.id === 'rebalance_bottleneck')!;
    expect(proposal.applicable).toBe(true);
    expect(proposal.movedSteps[0]!.stepId).toBe('a2');
    expect(proposal.proposedSheet.nodes.find((node) => node.id === 'a2')!.qualityCriterion).toBe('Проверка момента затяжки');
  });

  it('breaks equal load and VPP ties by stable move identity instead of edge traversal order', async () => {
    const sheet = grouped(); const operation = sheet.nodes[1]!;
    sheet.groups.push({ ...sheet.groups[0]!, id: 'c', code: 'c', title: 'c' });
    sheet.nodes.find((node) => node.id === 'a1')!.timeValue = 20;
    sheet.nodes.find((node) => node.id === 'a2')!.stationGroupId = 'b';
    sheet.nodes.find((node) => node.id === 'a2')!.id = 'b2';
    sheet.nodes.find((node) => node.id === 'b2')!.timeValue = 90;
    sheet.nodes.find((node) => node.id === 'b1')!.timeValue = 90;
    sheet.nodes.push({ ...operation, id: 'c1', stationGroupId: 'c', stepNo: 1, timeValue: 20 });
    sheet.edges[1]!.id = 'z-upstream';
    sheet.edges[2]!.from = 'c';
    sheet.edges.push({ ...sheet.edges[1]!, id: 'a-downstream', from: 'b', to: 'c' });
    const api = await engine();
    const first = api.proposeOptimizations(sheet).find((item) => item.id === 'rebalance_bottleneck')!;
    expect(first.applicable).toBe(true); expect(first.movedSteps[0]!.stepId).toBe('b1');
    sheet.edges.reverse(); sheet.nodes.reverse();
    const reordered = api.proposeOptimizations(sheet).find((item) => item.id === 'rebalance_bottleneck')!;
    expect(reordered.movedSteps).toEqual(first.movedSteps);
    expect(reordered.after).toEqual(first.after);
  });
});
