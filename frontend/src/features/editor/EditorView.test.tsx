// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createEmptySheet } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { EditorView } from './EditorView';
import { createEmptyProject } from '../../data/defaultConfigs';
import { createMapProblem } from './mapProblems';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
beforeEach(() => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) { this.open = true; });
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) { this.open = false; });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function mobileViewport(matches = true) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const query = { matches, media: '(max-width: 1099px)',
    addEventListener: (_: string, callback: (event: { matches: boolean }) => void) => listeners.add(callback),
    removeEventListener: (_: string, callback: (event: { matches: boolean }) => void) => listeners.delete(callback),
  };
  vi.stubGlobal('matchMedia', vi.fn(() => query));
  return { resize(value: boolean) { query.matches = value; act(() => listeners.forEach(listener => listener({ matches: value }))); }, listeners };
}

function renderEditor(options: { onLoss?: () => void } = {}) {
  const sheet = createEmptySheet('sheet'), selected = sheet.nodes[1]!.id;
  const props = { numericDraftCache: new Map(), numericDraftScope: 'editor', sheet, availableSheets: [sheet],
    onLevel: vi.fn(), analysis: analyzeSheet(sheet), readOnly: false, vsm: false, selected, selectedIds: [selected],
    onSelect: vi.fn(), onCopy: vi.fn(), onPaste: vi.fn(), canPaste: false, onSheetChange: vi.fn(), onEdit: vi.fn(async () => {}),
    onUndo: vi.fn(), onRedo: vi.fn(), onLoss: options.onLoss ?? vi.fn(), onMetrics: vi.fn(), onDraft: vi.fn(),
    viewport: { x: 0, y: 0, scale: 1 }, onViewport: vi.fn() };
  return { ...render(<EditorView {...props} />), props };
}

it('offers a closed read-only buffer viewer in the central column without changing the model or viewport', () => {
  const view = renderEditor();
  view.props.sheet.nodes[0]!.stockQty = 2;
  view.rerender(<EditorView {...view.props} analysis={analyzeSheet(view.props.sheet)} readOnly />);
  const summary = screen.getByText('Очереди DES'), details = summary.closest('details')!;
  expect(details.open).toBe(false);
  details.open = true; fireEvent(details, new Event('toggle'));
  expect(screen.getByLabelText('Время модели, с')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'В конец' }));
  expect(view.container.querySelector('.editor-canvas-column > details')).toBe(details);
  expect(view.container.querySelector('.canvas-drop details')).toBeNull();
  expect(view.props.onViewport).not.toHaveBeenCalled();
  expect(view.props.onSelect).not.toHaveBeenCalled();
  expect(view.props.onUndo).not.toHaveBeenCalled();
  expect(view.props.onRedo).not.toHaveBeenCalled();
  expect(view.props.onEdit).not.toHaveBeenCalled();
});

it('requires an explicit workstation before placing a step from the editor tool', async () => {
  const view = renderEditor();
  const sheet = view.props.sheet;
  sheet.groups = [
    { id: 'station-a', code: 'РМ 1', title: 'Сборка', kind: 'workstation', x: 200, y: 100, w: 240, h: 180, staff: 1, executionMode: 'serial', tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false },
    { id: 'station-b', code: 'РМ 2', title: 'Контроль', kind: 'workstation', x: 500, y: 100, w: 240, h: 180, staff: 1, executionMode: 'serial', tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false },
  ];
  const created = structuredClone(sheet), save = vi.fn(async (update: (draft: typeof sheet) => void) => update(created));
  view.rerender(<EditorView {...view.props} onEdit={save} />);

  fireEvent.click(within(screen.getByRole('navigation',{name:'Инструменты редактора'})).getByRole('button', { name: 'Шаг' }));
  expect(screen.getByRole('dialog', { name: 'Куда добавить шаг?' })).toBeTruthy();
  expect(save).not.toHaveBeenCalled();

  fireEvent.change(screen.getByLabelText('Рабочее место'), { target: { value: 'station-b' } });
  fireEvent.click(screen.getByRole('button', { name: 'Добавить шаг' }));
  expect(save).not.toHaveBeenCalled();
  fireEvent.pointerDown(view.container.querySelector('svg.process-canvas')!, { pointerId: 1, clientX: 420, clientY: 260 });
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));

  expect(created.nodes.at(-1)).toMatchObject({ kind: 'step', stationGroupId: 'station-b', stepNo: 1 });
  expect(view.props.onSelect).toHaveBeenLastCalledWith(created.nodes.at(-1)!.id);
});

it('starts placing a step owned by the selected workstation from its properties', async () => {
  const view = renderEditor();
  const sheet = structuredClone(view.props.sheet);
  sheet.groups = [{ id: 'station-a', code: 'РМ 1', title: 'Сборка', kind: 'workstation', x: 200, y: 100, w: 240, h: 180, staff: 1, executionMode: 'serial', tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false }];
  const save=vi.fn(async (update:(draft:typeof sheet)=>void)=>update(sheet));
  view.rerender(<EditorView {...view.props} sheet={sheet} selected="station-a" selectedIds={['station-a']} onEdit={save} />);

  fireEvent.click(screen.getByRole('button', { name: 'Добавить шаг в Сборка' }));

  expect(save).not.toHaveBeenCalled();
  fireEvent.pointerDown(view.container.querySelector('svg.process-canvas')!, { pointerId: 1, clientX: 420, clientY: 260 });
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(sheet.nodes.at(-1)).toMatchObject({ kind: 'step', stationGroupId: 'station-a', stepNo: 1 });
});

it('keeps the five essential tools visible on mobile and reveals secondary tools from More',()=>{
  mobileViewport();renderEditor();
  const rail=within(screen.getByRole('navigation',{name:'Инструменты редактора'}));
  for(const name of ['Выбор','Сдвиг','Масштаб','Шаг','Связь'])expect(rail.getByRole('button',{name})).toBeTruthy();
  fireEvent.click(rail.getByRole('button',{name:'Ещё инструменты'}));
  fireEvent.click(rail.getByRole('button',{name:'Элементы'}));
  expect(screen.getByRole('complementary',{name:'Каталог элементов'})).toBeTruthy();
});

it('cancels an active placement and clears it when switching to value stream view',()=>{
  const view=renderEditor();
  fireEvent.click(within(screen.getByRole('navigation',{name:'Инструменты редактора'})).getByRole('button',{name:'Шаг'}));
  expect(screen.getByRole('dialog',{name:'Куда добавить шаг?'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Отмена'}));
  expect(view.props.onEdit).not.toHaveBeenCalled();
  const step=within(screen.getByRole('navigation',{name:'Инструменты редактора'})).getByRole('button',{name:'Шаг'});
  expect(step.getAttribute('aria-pressed')).toBe('false');
});

it('disables placement and connection when the same sheet is displayed as КПСЦ',()=>{
  const view=renderEditor();
  const rail=within(screen.getByRole('navigation',{name:'Инструменты редактора'}));
  fireEvent.click(rail.getByRole('button',{name:'Связь'}));
  view.rerender(<EditorView {...view.props} vsm />);
  const updated=within(screen.getByRole('navigation',{name:'Инструменты редактора'}));
  expect(updated.getByRole('button',{name:'Выбор'}).getAttribute('aria-pressed')).toBe('true');
  expect(updated.getByRole('button',{name:'Связь'}).hasAttribute('disabled')).toBe(true);
});

it('exposes zoom and selection keyboard shortcuts without intercepting input fields',()=>{
  const view=renderEditor();
  fireEvent.keyDown(window,{key:'z'});
  const rail=within(screen.getByRole('navigation',{name:'Инструменты редактора'}));
  expect(rail.getByRole('button',{name:'Масштаб'}).getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(window,{key:'Escape'});
  expect(rail.getByRole('button',{name:'Выбор'}).getAttribute('aria-pressed')).toBe('true');
  fireEvent.keyDown(screen.getByLabelText('Название'),{key:'z'});
  expect(rail.getByRole('button',{name:'Выбор'}).getAttribute('aria-pressed')).toBe('true');
  expect(view.props.onEdit).not.toHaveBeenCalled();
});

it.each(['Вручную','Тележка','Машина','Грузовик'] as const)('uses the %s catalog template to create an edge with that transport method',async method=>{
  const view=renderEditor(),sheet=view.props.sheet,source=sheet.nodes.at(-1)!,destination=sheet.nodes[0]!,created=structuredClone(sheet);
  const save=vi.fn(async(update:(draft:typeof sheet)=>void)=>update(created));
  view.rerender(<EditorView {...view.props} selected={source.id} selectedIds={[source.id]} onEdit={save} />);
  const catalog=screen.getByRole('complementary',{name:'Каталог элементов'});
  const transport=within(catalog).getByRole('button',{name:method});
  expect(transport.querySelector('.transport-preview')).toBeTruthy();
  fireEvent.click(transport);
  expect(screen.getByRole('status').textContent).toContain(`Связь: ${method}`);
  fireEvent.pointerDown(view.container.querySelector(`[data-entity-id="${destination.id}"]`)!,{pointerId:1,clientX:500,clientY:180});
  await waitFor(()=>expect(save).toHaveBeenCalledTimes(1));
  expect(created.edges.at(-1)).toMatchObject({from:source.id,to:destination.id,method});
});

it('shows a КПСЦ heading and does not offer the flat-schema label for its workspace',()=>{
  const view=renderEditor();
  view.rerender(<EditorView {...view.props} vsm />);
  expect(screen.getByRole('heading',{name:/КПСЦ · карта потока создания ценности/})).toBeTruthy();
  expect(screen.queryByRole('heading',{name:/Плоская схема/})).toBeNull();
});

it('preserves playback across detail/map/viewport changes without assigning queues to child steps', () => {
  const view = renderEditor(), sheet = structuredClone(view.props.sheet), operation = sheet.nodes[1]!;
  sheet.nodes[0]!.stockQty = 2;
  sheet.groups = [{ id: operation.id, code: 'РМ 1', title: 'Сборка', kind: 'assembly', x: operation.x, y: operation.y,
    w: 180, h: 200, staff: 1, executionMode: 'serial', tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false, collapsed: false }];
  sheet.nodes = sheet.nodes.filter(node => node.id !== operation.id);
  sheet.nodes.push({ ...operation, id: 'child-step', kind: 'step', stationGroupId: operation.id, stepNo: 1, dependsOnStepIds: [] });
  const analysis = analyzeSheet(sheet); expect(analysis.simulation).not.toBeNull();
  const props = { ...view.props, sheet, analysis, readOnly: true };
  view.rerender(<EditorView {...props} />);
  const details = screen.getByText('Очереди DES').closest('details')!; details.open = true; fireEvent(details, new Event('toggle'));
  fireEvent.click(screen.getByRole('button', { name: 'В конец' }));
  const time = (screen.getByLabelText('Время модели, с') as HTMLInputElement).value;
  view.rerender(<EditorView {...props} vsm sheet={{ ...sheet, viewLevel: 'steps' }} viewport={{ x: 31, y: 22, scale: .3 }} />);
  expect((screen.getByLabelText('Время модели, с') as HTMLInputElement).value).toBe(time);
  const table = screen.getByText(/Таблица очередей ·/).closest('details')!; table.open = true; fireEvent(table, new Event('toggle'));
  expect(view.container.querySelectorAll('[data-buffer-row]')).toHaveLength(2);
  expect(view.container.querySelector('[data-buffer-row="child-step"]')).toBeNull();
  fireEvent.keyDown(screen.getByRole('region', { name: 'Таблица очередей' }), { key: 'z', ctrlKey: true });
  expect(props.onUndo).not.toHaveBeenCalled(); expect(props.onEdit).not.toHaveBeenCalled(); expect(props.onViewport).not.toHaveBeenCalled();
});

it('keeps drag/drop coordinates relative to the drawing surface below the open playback controls', () => {
  const view = renderEditor(), sheet = structuredClone(view.props.sheet); sheet.nodes[0]!.stockQty = 2;
  const edits: Array<(draft: typeof sheet) => void> = [];
  view.rerender(<EditorView {...view.props} sheet={sheet} analysis={analyzeSheet(sheet)} viewport={{ x: 10, y: 20, scale: 2 }}
    onEdit={async update => { edits.push(update); }} />);
  const details = screen.getByText('Очереди DES').closest('details')!; details.open = true; fireEvent(details, new Event('toggle'));
  const drop = view.container.querySelector<HTMLElement>('.canvas-drop')!;
  vi.spyOn(drop, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 300, 900, 600));
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.assign(event, { clientX: 250, clientY: 450, dataTransfer: { getData: () => 'workstation' } }); fireEvent(drop, event);
  expect(edits).toHaveLength(1); edits[0]!(sheet);
  // Surface-relative (70,65) is snapped by the existing model to its 20-unit grid.
  expect(sheet.nodes.at(-1)).toMatchObject({ x: 80, y: 60 });
  expect(details.parentElement).toBe(drop.parentElement);
});

it('opens a mobile properties surface explicitly and returns to the map without changing selection or viewport',()=>{
 mobileViewport();const view=renderEditor();expect(view.container.querySelector('[data-editor-surface="map"]')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Свойства'}));expect(screen.getByLabelText('Панель свойств')).toBeTruthy();
 expect(view.container.querySelector<HTMLElement>('.editor-workspace')?.dataset.canvasVisibility).toBe('visible');
 fireEvent.click(screen.getByRole('button',{name:'К карте'}));expect(view.container.querySelector('[data-editor-surface="map"]')).toBeTruthy();
 expect(view.props.onViewport).not.toHaveBeenCalled();expect(view.props.onSelect).not.toHaveBeenCalled();expect(view.props.onEdit).not.toHaveBeenCalled();
});
it('returns the mobile canvas to view after choosing a transport method',()=>{
 mobileViewport();const view=renderEditor();fireEvent.click(screen.getByRole('button',{name:'Элементы'}));
 expect(view.container.querySelector('[data-editor-surface="catalog"]')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Тележка'}));
 expect(view.container.querySelector('[data-editor-surface="map"]')).toBeTruthy();
 expect(view.container.querySelector<HTMLElement>('.editor-workspace')?.dataset.canvasVisibility).toBe('visible');
 expect(within(screen.getByRole('navigation',{name:'Инструменты редактора'})).getByRole('button',{name:'Связь'})).toHaveAttribute('aria-pressed','true');
 expect(view.props.onEdit).not.toHaveBeenCalled();expect(view.props.onViewport).not.toHaveBeenCalled();
});
it('returns catalog tools to desktop layout on resize and removes its media listener',()=>{
 const media=mobileViewport(),view=renderEditor();fireEvent.click(screen.getByRole('button',{name:'Элементы'}));
 expect(screen.getByRole('complementary',{name:'Каталог элементов'})).toBeTruthy();media.resize(false);
 expect(view.container.querySelector('[data-editor-surface="desktop"]')).toBeTruthy();expect(screen.queryByRole('dialog')).toBeNull();
 expect(view.props.onEdit).not.toHaveBeenCalled();view.unmount();expect(media.listeners.size).toBe(0);
});
it('closes the mobile properties surface before its problem action opens another dialog',()=>{
 mobileViewport();const onLoss=vi.fn();const view=renderEditor({onLoss});fireEvent.click(screen.getByRole('button',{name:'Свойства'}));
 fireEvent.click(screen.getByText(/Проблемы ·/));fireEvent.click(screen.getByRole('button',{name:'Зафиксировать проблему'}));
 expect(onLoss).toHaveBeenCalledTimes(1);expect(screen.queryByLabelText('Панель свойств')).toBeNull();expect(view.props.onEdit).not.toHaveBeenCalled();
});

it('keeps desktop shortcuts active without creating a modal focus scope', () => {
  mobileViewport(false);
  const { props } = renderEditor();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
  expect(props.onUndo).toHaveBeenCalledTimes(1);
});

it('keeps editing shortcuts inert while an external native dialog is open',()=>{
 const media=mobileViewport(false),view=renderEditor(),external=document.createElement('dialog');document.body.append(external);external.open=true;
 media.resize(true);fireEvent.keyDown(window,{key:'Delete'});fireEvent.keyDown(window,{key:'z',ctrlKey:true});
 expect(view.props.onEdit).not.toHaveBeenCalled();expect(view.props.onUndo).not.toHaveBeenCalled();external.remove();
 fireEvent.click(screen.getByRole('button',{name:'Свойства'}));expect(screen.getByLabelText('Панель свойств')).toBeTruthy();
});
it('does not create a second mobile modal when another native dialog opens over properties',async()=>{
 mobileViewport();const view=renderEditor();fireEvent.click(screen.getByRole('button',{name:'Свойства'}));
 const external=document.createElement('dialog');await act(async()=>{document.body.append(external);external.open=true;});
 expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
 external.remove();fireEvent.click(screen.getByRole('button',{name:'К карте'}));expect(view.container.querySelector('[data-editor-surface="map"]')).toBeTruthy();
});
it('offers one mobile surface at a time and preserves selection while opening the objects list',()=>{
 mobileViewport();const view=renderEditor();fireEvent.click(screen.getByRole('button',{name:'Свойства'}));
 expect(screen.getByLabelText('Панель свойств')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Элементы'}));
 expect(screen.queryByLabelText('Панель свойств')).toBeNull();expect(screen.getByRole('complementary',{name:'Каталог элементов'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Список объектов'}));
 const object=screen.getByRole('button',{name:'Рабочее место 1'});fireEvent.click(object);
 expect(view.props.onSelect).toHaveBeenCalledWith(view.props.sheet.nodes[1]!.id,false);expect(view.props.onEdit).not.toHaveBeenCalled();
 fireEvent.click(screen.getAllByRole('button',{name:'К карте'})[0]!);expect(view.props.onViewport).not.toHaveBeenCalled();
});

it('focuses and scrolls to the problem list when its map marker is selected', () => {
  const project = createEmptyProject('project', 'guest'), sheet = project.sheets[0]!, entityId = sheet.nodes[1]!.id;
  const loss = createMapProblem(project, { projectId: project.id, sheetId: sheet.id, entityId, id: 'problem' }, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' });
  render(<EditorView losses={[loss]} numericDraftCache={new Map()} numericDraftScope="editor" sheet={sheet} availableSheets={[sheet]} onLevel={vi.fn()} analysis={analyzeSheet(sheet)} readOnly={false} vsm={false} selected={entityId} selectedIds={[entityId]} onSelect={vi.fn()} onCopy={vi.fn()} onPaste={vi.fn()} canPaste={false} onSheetChange={vi.fn()} onEdit={async () => {}} onUndo={vi.fn()} onRedo={vi.fn()} onLoss={vi.fn()} onMetrics={vi.fn()} onDraft={vi.fn()} viewport={{ x: 0, y: 0, scale: 1 }} onViewport={vi.fn()} />);
  const problems = screen.getByLabelText('Проблемы объекта');
  problems.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole('button', { name: /^Проблема №1,/ }));
  expect(document.activeElement).toBe(problems);
  expect(problems.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
});
