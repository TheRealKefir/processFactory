// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { Canvas } from './Canvas';
import { createMapProblem } from './mapProblems';
import { hierarchyFixture } from './hierarchyFixture.testUtils';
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
it.each([.5, 2])('keeps annotation geometry in SVG units when external scale is %s', factor => {
  const sheet = createEmptyProject('p', 'guest').sheets[0]!;
  sheet.nodes.forEach((node, index) => { node.x = [40, 650, 1100][index]!; node.y = 250; });
  let zoom = 1;
  const originalBox = Object.getOwnPropertyDescriptor(SVGElement.prototype, 'getBBox');
  const originalMatrix = Object.getOwnPropertyDescriptor(SVGElement.prototype, 'getScreenCTM');
  Object.defineProperty(SVGElement.prototype, 'getBBox', { configurable: true, value() { return { x: 0, y: -10, width: 120, height: 48 }; } });
  Object.defineProperty(SVGElement.prototype, 'getScreenCTM', { configurable: true, value() { return { a: zoom, b: 0, c: 0, d: zoom, e: 120, f: 80 }; } });
  const rectangle = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const node = sheet.nodes.find(node => node.id === this.getAttribute('data-entity-id'));
    const values = this.matches('svg.process-canvas') ? [0, 0, 1600, 900] : node ? [node.x, node.y, 180, 80] : [0, 0, 0, 0];
    return new DOMRect(120 + values[0]! * zoom, 80 + values[1]! * zoom, values[2]! * zoom, values[3]! * zoom);
  });
  try {
    const slice = { key: 'normal', timeSec: 0, finalOnly: false, rows: sheet.edges.map(edge => ({ edgeId: edge.id, label: edge.id, readyQty: 3, inTransitQty: 1, receivedQty: 2 })) };
    const view = renderKpsc(sheet, { vsm: false, bufferSlice: slice });
    const placements = () => [...view.container.querySelectorAll('.buffer-annotation')].map(label => ({
      id: label.getAttribute('data-buffer-edge-id'),
      rect: ['x', 'y', 'width', 'height'].map(key => label.querySelector('rect')!.getAttribute(key)),
      leader: label.querySelector('path')!.getAttribute('d'),
    }));
    const before = placements(); expect(before).toHaveLength(2);
    zoom = factor;
    view.rerender(<Canvas {...view.props} bufferSlice={{ ...slice, key: 'scaled' }} />);
    expect(placements()).toEqual(before);
  } finally {
    rectangle.mockRestore();
    for (const [name, descriptor] of [['getBBox', originalBox], ['getScreenCTM', originalMatrix]] as const) {
      if (descriptor) Object.defineProperty(SVGElement.prototype, name, descriptor);
      else Reflect.deleteProperty(SVGElement.prototype, name);
    }
  }
});
it.each([false, true])('places each buffer slice on its own edge without intercepting selection in vsm=%s', vsm => {
  const project = createEmptyProject('p', 'guest'), sheet = project.sheets[0]!;
  sheet.nodes.forEach((node, index) => { node.x = [40, 650, 1100][index]!; node.y = 250; });
  const originalBox = Object.getOwnPropertyDescriptor(SVGElement.prototype, 'getBBox');
  Object.defineProperty(SVGElement.prototype, 'getBBox', { configurable: true, value() { return { x: 0, y: -10, width: 120, height: 48 }; } });
  const rectangle = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const node = sheet.nodes.find(node => node.id === this.getAttribute('data-entity-id'));
    const values = this.matches('svg.process-canvas') ? [0, 0, 1600, 900] : node ? [node.x, node.y, 180, 80] : [0, 0, 0, 0];
    return new DOMRect(...values as [number, number, number, number]);
  });
  try {
    const onBufferAnnotationCount = vi.fn(), before = structuredClone(sheet);
    const view = renderKpsc(sheet, { vsm, onBufferAnnotationCount, bufferSlice: { key: 'scope:0', timeSec: 0, finalOnly: false, rows: sheet.edges.map((edge, index) => ({ edgeId: edge.id, label: `Переход ${index + 1}`, readyQty: index + 3, inTransitQty: index + 5, receivedQty: index + 7 })) } });
    const { props } = view;
    const annotations = screen.getAllByRole('img', { name: /^Очереди на переходе/ });
    expect(annotations).toHaveLength(2);
    expect(annotations[0]).toHaveAccessibleName('Очереди на переходе Переход 1, время 0 с. Перед операцией 7, готово к отправке 3, в пути 5. Модельный прогноз');
    expect(annotations[1]).toHaveAccessibleName('Очереди на переходе Переход 2, время 0 с. Перед операцией 8, готово к отправке 4, в пути 6. Модельный прогноз');
    expect(annotations[0]).not.toHaveAttribute('tabindex');
    expect(onBufferAnnotationCount).toHaveBeenLastCalledWith('scope:0', 2);
    view.rerender(<Canvas {...props} viewport={{ x: -5000, y: -5000, scale: .2 }} />);
    expect(screen.queryByRole('img', { name: /^Очереди на переходе/ })).toBeNull();
    expect(onBufferAnnotationCount).toHaveBeenLastCalledWith('scope:0', 0);
    expect(sheet).toEqual(before);
    expect(props.onSelect).not.toHaveBeenCalled(); expect(props.onViewport).not.toHaveBeenCalled();
  } finally { rectangle.mockRestore(); if (originalBox) Object.defineProperty(SVGElement.prototype, 'getBBox', originalBox); else Reflect.deleteProperty(SVGElement.prototype, 'getBBox'); }
});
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
  it.each(['sticky', 'edge', 'ref'] as const)('uses a valid map node as the connection source when %s was selected first', invalidKind => {
    const sheet = createEmptyProject('p', 'guest').sheets[0]!;
    const [first, second, third] = sheet.nodes;
    const invalidId = invalidKind === 'sticky' ? 'note' : invalidKind === 'edge' ? sheet.edges[0]!.id : 'sheet-ref';
    if (invalidKind === 'sticky') sheet.stickies.push({ id: invalidId, x: 0, y: 0, text: 'Note' });
    if (invalidKind === 'ref') sheet.nodes.push({ ...first!, id: invalidId, kind: 'ref', refSheetId: 'other-sheet' });
    const onSelect = vi.fn(), onConnect = vi.fn();
    const view = renderKpsc(sheet, { vsm: false, selected: invalidId, selectedIds: [invalidId], toolMode: 'connect', onSelect, onConnect });
    const firstTarget = view.container.querySelector(`[data-entity-id="${first!.id}"]`)!;
    fireEvent.pointerDown(firstTarget, { pointerId: 1, clientX: 0, clientY: 0 });

    expect(onSelect).toHaveBeenLastCalledWith(first!.id);
    expect(onConnect).not.toHaveBeenCalled();

    view.rerender(<Canvas {...view.props} selected={first!.id} selectedIds={[first!.id]} />);
    fireEvent.pointerDown(view.container.querySelector(`[data-entity-id="${second!.id}"]`)!, { pointerId: 2, clientX: 0, clientY: 0 });
    expect(onConnect).toHaveBeenCalledExactlyOnceWith(first!.id, second!.id);
    expect(sheet.nodes.some(node => node.id === third!.id)).toBe(true);
  });

  it('does not use a valid but hidden selection as the source in a focused hierarchy view', () => {
    const sheet = hierarchyFixture();
    const onSelect = vi.fn(), onConnect = vi.fn();
    const view = renderKpsc(sheet, { vsm: false, hierarchyFocus: { kind: 'container', containerId: 'p' },
      selected: 'b', selectedIds: ['b'], toolMode: 'connect', onSelect, onConnect });

    fireEvent.pointerDown(view.container.querySelector('[data-entity-id="a"]')!, { pointerId: 1, clientX: 0, clientY: 0 });

    expect(onSelect).toHaveBeenLastCalledWith('a');
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('uses a separate deterministic value-stream layout without changing saved schema positions', () => {
    const sheet = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z').sheets[0]!;
    sheet.nodes.forEach((node, index) => { node.x = 900 - index * 320; node.y = 360 + index * 40; });
    const savedPositions = sheet.nodes.map(node => [node.id, node.x, node.y]);
    const view = renderKpsc(sheet, { vsm: false });
    const position = (id: string) => view.container.querySelector(`[data-entity-id="${id}"]`)!.getAttribute('transform');
    const schemaPositions = new Map(sheet.nodes.map(node => [node.id, position(node.id)]));

    view.rerender(<Canvas {...view.props} vsm />);

    expect(sheet.nodes.map(node => [node.id, node.x, node.y])).toEqual(savedPositions);
    expect(sheet.nodes.every(node => position(node.id) !== schemaPositions.get(node.id))).toBe(true);
    expect([...view.container.querySelectorAll('g.diagram-edge[data-edge-id]')].map(edge => edge.getAttribute('data-edge-id')))
      .toEqual(sheet.edges.map(edge => edge.id));
  });

  it('places an object at the world coordinate under the pointer in placement mode', () => {
    const sheet = createEmptyProject('p', 'guest').sheets[0]!;
    const onPlace = vi.fn(), onToolModeChange = vi.fn();
    const view = renderKpsc(sheet, {
      toolMode: 'place', onPlace, onToolModeChange,
      viewport: { x: 20, y: 10, scale: 2 },
    });
    vi.spyOn(view.container.querySelector('svg.process-canvas')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 500, 300));

    fireEvent(view.container.querySelector('svg.process-canvas')!, new MouseEvent('pointerdown', {
      bubbles: true, clientX: 220, clientY: 150,
    }));

    expect(onPlace).toHaveBeenCalledWith({ x: 50, y: 45 });
    expect(view.props.onToolModeChange).toHaveBeenCalledWith('select');
  });

  it('zooms around the clicked map point and exits the tool on Escape', () => {
    const sheet = createEmptyProject('p', 'guest').sheets[0]!;
    const onViewport = vi.fn(), onToolModeChange = vi.fn();
    const view = renderKpsc(sheet, {
      toolMode: 'zoom', onToolModeChange, onViewport,
      viewport: { x: 20, y: 10, scale: 2 },
    });
    const canvas = view.container.querySelector('svg.process-canvas')!;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 500, 300));

    fireEvent(canvas, new MouseEvent('pointerdown', { bubbles: true, clientX: 220, clientY: 150 }));
    expect(onViewport).toHaveBeenCalledWith({ x: -5, y: -12.5, scale: 2.5 });

    fireEvent.keyDown(canvas, { key: 'Escape' });
    expect(onToolModeChange).toHaveBeenCalledWith('select');
  });

  it('fits a new default value-stream viewport to the rendered canvas', () => {
    const sheet = createEmptyProject('p', 'guest').sheets[0]!;
    sheet.nodes.forEach((node, index) => { node.x = index * 900; node.y = index * 400; });
    const onViewport = vi.fn();
    const boundsSpy = vi.spyOn(SVGSVGElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1280, 800));
    try {
      const view = renderKpsc(sheet, { vsm: true, onViewport, viewport: { x: 20, y: 20, scale: 1 } });

      expect(onViewport).toHaveBeenCalled();
      const fitted = onViewport.mock.calls.at(-1)![0];
      const bounds = [...view.container.querySelectorAll<SVGGElement>('.diagram-node')].map(node => {
        const [x, y] = node.getAttribute('transform')!.match(/translate\(([^,]+),([^\)]+)\)/)!.slice(1).map(Number);
        const width = node.querySelector('rect') ? Number(node.querySelector('rect')!.getAttribute('width')) : 180;
        return { left: fitted.x + x! * fitted.scale, top: fitted.y + y! * fitted.scale,
          right: fitted.x + (x! + width) * fitted.scale, bottom: fitted.y + (y! + 80) * fitted.scale };
      });
      expect(Math.min(...bounds.map(bound => bound.left))).toBeGreaterThanOrEqual(0);
      expect(Math.min(...bounds.map(bound => bound.top))).toBeGreaterThanOrEqual(0);
      expect(Math.max(...bounds.map(bound => bound.right))).toBeLessThan(1280);
      expect(Math.max(...bounds.map(bound => bound.bottom))).toBeLessThan(800);
      const callCount = onViewport.mock.calls.length;
      view.rerender(<Canvas {...view.props} vsm={false} viewport={fitted} />);
      view.rerender(<Canvas {...view.props} vsm viewport={fitted} />);
      expect(onViewport).toHaveBeenCalledTimes(callCount);
    } finally { boundsSpy.mockRestore(); }
  });

  it('preserves an existing custom value-stream viewport when reopening the view', () => {
    const sheet = createEmptyProject('p', 'guest').sheets[0]!;
    const onViewport = vi.fn();
    renderKpsc(sheet, { vsm: true, onViewport, viewport: { x: -140, y: 90, scale: .65 } });

    expect(onViewport).not.toHaveBeenCalled();
  });

  it('shows clickable source diagnostics for partial, cyclic, disconnected and dangling graph elements', () => {
    const sheet = createEmptyProject('p', 'guest').sheets[0]!;
    const [first, second, third] = sheet.nodes;
    sheet.edges = [
      { ...sheet.edges[0]!, id: 'cycle-ab', from: first!.id, to: second!.id },
      { ...sheet.edges[0]!, id: 'cycle-ba', from: second!.id, to: first!.id },
      { ...sheet.edges[0]!, id: 'dangling', from: 'removed-node', to: third!.id },
    ];
    const view = renderKpsc(sheet, { vsm: true });
    const status = screen.getByRole('status', { name: 'КПСЦ показан частично' });
    fireEvent.click(status.querySelector('summary')!);

    expect(status).toHaveTextContent(/проверьте связи/i);
    for (const id of ['cycle-ab', 'cycle-ba', 'dangling', first!.id, second!.id, third!.id]) {
      const source = view.container.querySelector<HTMLButtonElement>(`[data-diagnostic-id="${id}"]`)!;
      fireEvent.click(source);
      expect(view.props.onSelect).toHaveBeenLastCalledWith(id);
    }
    expect(view.container.querySelectorAll('g.diagram-edge[data-edge-id]')).toHaveLength(2);
    expect(view.container.querySelector('[data-edge-id="dangling"]')).toBeNull();
  });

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
    expect(view.container.querySelectorAll('[data-entity-id="rm1"] text.node-title')).toHaveLength(1);
    expect(view.container.querySelector(`[data-entity-id="${stepId}"] text.node-title`)?.textContent).toBe('2. Повтор');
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
    expect(view.container.querySelector(`.kpsc-wip[data-edge-id="${base.id}"]`)).not.toBeNull();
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
