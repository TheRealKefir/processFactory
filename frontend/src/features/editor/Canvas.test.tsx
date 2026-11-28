// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { Canvas } from './Canvas';
import { createMapProblem } from './mapProblems';
import type { ProcessSheet } from '../../types/domain';

function renderKpsc(sheet: ProcessSheet, options: Partial<React.ComponentProps<typeof Canvas>> = {}) {
  const props: React.ComponentProps<typeof Canvas> = {
    sheet, analysis: analyzeSheet(sheet), selected: null, selectedIds: [], onSelect: vi.fn(),
    onMove: vi.fn(), onConnect: vi.fn(), readOnly: false, vsm: true, grid: false,
    connect: false, viewport: { x: 0, y: 0, scale: 1 }, onViewport: vi.fn(), ...options,
  };
  return { ...render(<Canvas {...props} />), props };
}

afterEach(cleanup);
describe('map markers and material flow', () => {
  it.each([false, true])('opens one readable problem counter in map mode vsm=%s at minimum zoom', vsm => {
    const project = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z'), sheet = project.sheets[0]!;
    const entityId = sheet.nodes[1]!.id;
    const first = createMapProblem(project, { projectId: 'p', sheetId: sheet.id, entityId, id: 'one' }, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' });
    const onSelect = vi.fn();
    render(<Canvas sheet={sheet} analysis={analyzeSheet(sheet)} selected={null} selectedIds={[]} onSelect={onSelect} onMove={vi.fn()} onConnect={vi.fn()} readOnly={false} vsm={vsm} grid={false} connect={false} viewport={{ x: 20, y: 20, scale: .2 }} onViewport={vi.fn()} losses={[first, { ...first, id: 'two' }]} />);
    const marker = screen.getByRole('button', { name: `2 проблемы, ${sheet.nodes[1]!.title}` });
    expect(marker.textContent).toBe('×2');
    expect(marker.closest('svg')).toBeNull();
    expect(marker.querySelector('polygon')!.getAttribute('points')!.split(' ')).toHaveLength(14);
    fireEvent.click(marker); expect(onSelect).toHaveBeenCalledExactlyOnceWith(entityId);
  });
  it('renders material flow edges as solid lines in VSM', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    const view = render(<Canvas sheet={sheet} analysis={analyzeSheet(sheet)} selected={null} selectedIds={[]} onSelect={vi.fn()} onMove={vi.fn()} onConnect={vi.fn()} readOnly vsm grid={false} connect={false} viewport={{ x: 0, y: 0, scale: 1 }} onViewport={vi.fn()} />);
    expect(view.container.querySelector('path[marker-end]')!.getAttribute('stroke-dasharray')).toBeNull();
  });
});

describe('KPSC rendering of existing inputs', () => {
  it.each([undefined, 0, 3])('renders warehouse shape and available stock %s without inferring WIP', quantity => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    sheet.nodes[0]!.stockQty = quantity;
    const view = renderKpsc(sheet);
    expect(view.container.querySelector('.kpsc-warehouse polygon')).not.toBeNull();
    expect(view.container.querySelector('.diagram-node[data-entity-id="'+sheet.nodes[1]!.id+'"] rect')).not.toBeNull();
    expect(screen.getByText(quantity === undefined ? 'Запас не задан' : `Доступный запас: ${quantity} шт`)).toBeInTheDocument();
    expect(view.container.querySelector('.kpsc-wip')).toBeNull();
  });

  it.each([undefined, 0, 3])('renders only explicit startup WIP %s independently of batch, capacity and NZP form', quantity => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    const edge = sheet.edges[0]!;
    edge.batchSize = 2; edge.bufferCapacity = 9;
    sheet.nzpItems = [{ id: 'static', name: 'Форма', priceRub: 10, qtyStart: 7, qtyEnd: 5, isFastener: false }];
    if (quantity !== undefined) sheet.shiftConfig.initialWipByEdge = { [edge.id]: quantity };
    const view = renderKpsc(sheet);
    expect(view.container.querySelectorAll('.kpsc-wip')).toHaveLength(quantity === undefined ? 0 : 1);
    expect(screen.queryAllByText('I', { selector: '.diagram-edge text' })).toHaveLength(0);
    expect(screen.getAllByText('Партия: 2 шт · Время: 2 сек')).toHaveLength(1);
    if (quantity !== undefined) {
      const pile = screen.getByRole('button', { name: `НЗП на старте связи: ${quantity} шт` });
      fireEvent.click(pile);
      expect(view.props.onSelect).toHaveBeenLastCalledWith(edge.id);
    }
  });

  it('leaves invalid and dangling initial WIP to diagnostics without inventing quantities', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    sheet.shiftConfig.initialWipByEdge = { [sheet.edges[0]!.id]: -1, removed: 3 };
    const view = renderKpsc(sheet);
    expect(view.props.analysis.validation.some(item => item.fieldPath.includes('initialWipByEdge'))).toBe(true);
    expect(view.container.querySelectorAll('.kpsc-wip')).toHaveLength(0);
  });

  it('selects an annotated edge and preserves every input and analysis while switching views', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    const view = renderKpsc(sheet, { readOnly: true });
    const before = JSON.stringify({ sheet, analysis: view.props.analysis });
    const label = screen.getAllByRole('button', { name: /Материальный поток:.*Партия: 1 шт/ })[0]!;
    fireEvent.click(label);
    expect(view.props.onSelect).toHaveBeenCalledWith(sheet.edges[0]!.id, false);
    view.rerender(<Canvas {...view.props} vsm={false} />);
    view.rerender(<Canvas {...view.props} vsm />);
    expect(JSON.stringify({ sheet, analysis: view.props.analysis })).toBe(before);
    expect(view.props.onMove).not.toHaveBeenCalled();
  });

  it('keeps group codes and step numbers without a second step list in KPSC', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    sheet.viewLevel = 'steps';
    sheet.groups = [{ id: 'rm1', code: 'РМ1', title: 'Повтор', kind: 'workstation', x: 320, y: 80, w: 240, h: 220,
      staff: 1, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false }];
    const stepId = sheet.nodes[1]!.id;
    sheet.nodes[1] = { ...sheet.nodes[1]!, kind: 'step', stationGroupId: 'rm1', stepNo: 2, title: 'Повтор' };
    const view = renderKpsc(sheet);
    expect(view.container.querySelectorAll('[data-entity-id="rm1"] > text.node-title')).toHaveLength(1);
    expect(view.container.querySelector(`[data-entity-id="${stepId}"] > text.node-title`)?.textContent).toBe('2. Повтор');
    expect(view.container.querySelector(`[data-entity-id="rm1"]`)?.textContent).not.toContain('2. Повтор');
  });

  it('reveals a spotlighted step from stations view without changing the stored view level', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    const stepId = sheet.nodes[1]!.id;
    sheet.viewLevel = 'stations';
    sheet.groups = [{ id: 'rm1', code: 'РМ1', title: 'Пост сборки', kind: 'workstation', x: 320, y: 80, w: 240, h: 220,
      staff: 1, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false }];
    sheet.nodes[1] = { ...sheet.nodes[1]!, kind: 'step', stationGroupId: 'rm1', stepNo: 2, title: 'Затянуть соединение' };

    const view = renderKpsc(sheet, { vsm: false, viewLevelOverride: 'steps', selected: stepId, selectedIds: [stepId] });

    expect(view.container.querySelector(`[data-entity-id="${stepId}"]`)).toHaveClass('selected');
    expect(view.container.querySelector('[data-entity-id="rm1"]')?.textContent).toContain('2. Затянуть соединение');
    expect(sheet.viewLevel).toBe('stations');
  });

  it('separates dense callouts and startup WIP from the numbered issue marker without moving nodes', () => {
    const project = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z');
    const sheet = project.sheets[0]!;
    const base = sheet.edges[0]!;
    base.batchSize = 2;
    sheet.edges = [base, { ...base, id: 'parallel-2' }, { ...base, id: 'parallel-3' }];
    sheet.shiftConfig.initialWipByEdge = { [base.id]: 0, 'parallel-2': 3 };
    const loss = createMapProblem(project, { projectId: 'p', sheetId: sheet.id, entityId: base.id, id: 'loss-edge' }, { observation: 'НЗП', mudaType: 'Ожидание', hypothesis: '' });
    const view = renderKpsc(sheet, { losses: [loss] });
    const callouts = [...view.container.querySelectorAll<SVGGElement>('.kpsc-annotation')];
    const calloutRects = callouts.map(item => item.querySelector<SVGRectElement>('.kpsc-annotation-hit')!);
    expect(calloutRects).toHaveLength(3);
    expect(new Set(calloutRects.map(item => item.getAttribute('y'))).size).toBe(3);
    expect(callouts.map(item => item.textContent).join(' ')).toContain('Партия: 2 шт · Время: 2 сек');
    expect(view.container.querySelectorAll('.kpsc-wip')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Проблема №1, Склад → Рабочее место 1' })).toBeInTheDocument();
    expect(view.container.querySelector('.kpsc-wip')!.getAttribute('data-edge-id')).toBe(base.id);
    expect(JSON.stringify(sheet.nodes.map(node => [node.id, node.x, node.y]))).toBe(JSON.stringify([[sheet.nodes[0]!.id, 80, 180], [sheet.nodes[1]!.id, 320, 180], [sheet.nodes[2]!.id, 560, 180]]));
  });

  it('keeps KPSC annotation hit targets at least 44 screen pixels at overview zoom', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    sheet.shiftConfig.initialWipByEdge = { [sheet.edges[0]!.id]: 0 };
    const view = renderKpsc(sheet, { viewport: { x: 0, y: 0, scale: .2 } });
    const targets = [...view.container.querySelectorAll<SVGRectElement>('.kpsc-annotation-hit')];
    expect(targets.length).toBeGreaterThanOrEqual(2);
    expect(targets.every(target => Number(target.getAttribute('height')) * .2 >= 44)).toBe(true);
  });

  it('does not overlap two WIP targets at overview zoom', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    const edge = sheet.edges[0]!;
    sheet.edges = [edge, { ...edge, id: 'second' }];
    sheet.shiftConfig.initialWipByEdge = { [edge.id]: 0, second: 3 };
    const view = renderKpsc(sheet, { viewport: { x: 0, y: 0, scale: .2 } });
    const yPositions = [...view.container.querySelectorAll<SVGGElement>('.kpsc-wip')].map(pile => {
      const y = Number(pile.getAttribute('transform')!.match(/,([^,]+)\)/)![1]);
      return y * .2;
    });
    expect(Math.abs(yPositions[1]! - yPositions[0]!)).toBeGreaterThanOrEqual(44);
  });
});
