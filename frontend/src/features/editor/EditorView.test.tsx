// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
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

it('uses a native modal for a mobile inspector and closes it through Escape even from a field', () => {
  mobileViewport();
  renderEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Свойства' }));
  const panel = screen.getByRole('dialog', { name: 'Свойства объекта' }) as HTMLDialogElement;
  expect(panel.open).toBe(true);
  expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);
  fireEvent.focus(screen.getByLabelText('Название', { exact: true }));
  fireEvent(panel, new Event('cancel', { cancelable: true }));
  expect(panel.open).toBe(false);
});

it('releases mobile modality on desktop resize and removes its media listener on unmount', () => {
  const media = mobileViewport();
  const view = renderEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Каталог' }));
  expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);
  media.resize(false);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('complementary', { name: 'Каталог элементов' })).toBeTruthy();
  expect(HTMLDialogElement.prototype.close).toHaveBeenCalled();
  view.unmount();
  expect(media.listeners.size).toBe(0);
});

it('closes a mobile drawer before an inspector action opens a separate dialog', () => {
  mobileViewport();
  const onLoss = vi.fn(() => expect(document.querySelector('dialog[data-editor-drawer][open]')).toBeNull());
  renderEditor({ onLoss });
  fireEvent.click(screen.getByRole('button', { name: 'Свойства' }));
  expect(screen.getByRole('dialog', { name: 'Свойства объекта' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Зафиксировать проблему' }));
  expect(onLoss).toHaveBeenCalledTimes(1);
});

it('keeps desktop shortcuts active without creating a modal focus scope', () => {
  mobileViewport(false);
  const { props } = renderEditor();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
  expect(props.onUndo).toHaveBeenCalledTimes(1);
});

it('opens with one click after resizing while a separate native dialog is open', () => {
  const media = mobileViewport(false);
  renderEditor();
  const invoker = screen.getByRole('button', { name: 'Свойства' });
  fireEvent.click(invoker);
  const external = document.createElement('dialog');
  document.body.append(external); external.open = true;
  media.resize(true);
  expect(HTMLDialogElement.prototype.showModal).not.toHaveBeenCalled();
  external.remove();
  fireEvent.click(invoker);
  expect(HTMLDialogElement.prototype.showModal).toHaveBeenCalledTimes(1);
  expect((screen.getByRole('dialog', { name: 'Свойства объекта' }) as HTMLDialogElement).open).toBe(true);
});

it('releases an active mobile drawer when a separate native dialog opens later', async () => {
  mobileViewport();
  renderEditor();
  const invoker = screen.getByRole('button', { name: 'Свойства' });
  fireEvent.click(invoker);
  const panel = screen.getByRole('dialog', { name: 'Свойства объекта' }) as HTMLDialogElement;
  const external = document.createElement('dialog');
  await act(async () => { document.body.append(external); external.open = true; });
  expect(panel.open).toBe(false);
  external.remove();
  fireEvent.click(invoker);
  expect(panel.open).toBe(true);
});
it('opens only one drawer and keeps object selection available after reopening the catalog', () => {
  const sheet = createEmptySheet('sheet');
  const onSelect = vi.fn();
  const view = render(<EditorView numericDraftCache={new Map()} numericDraftScope="editor" sheet={sheet} availableSheets={[sheet]} onLevel={vi.fn()} analysis={analyzeSheet(sheet)} readOnly={false} vsm={false} selected={null} selectedIds={[]} onSelect={onSelect} onCopy={vi.fn()} onPaste={vi.fn()} canPaste={false} onSheetChange={vi.fn()} onEdit={async () => {}} onUndo={vi.fn()} onRedo={vi.fn()} onLoss={vi.fn()} onMetrics={vi.fn()} onDraft={vi.fn()} viewport={{ x: 0, y: 0, scale: 1 }} onViewport={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Свойства' }));
  expect(view.container.querySelector('.inspector-wrap.open')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Каталог' }));
  expect(view.container.querySelector('.palette.open')).not.toBeNull();
  expect(view.container.querySelector('.inspector-wrap.open')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Рабочее место 1' }));
  expect(onSelect).toHaveBeenCalledWith(sheet.nodes[1]!.id, false);
  expect(view.container.querySelector('.palette.open')).toBeNull();
  expect(view.container.querySelector('.inspector-wrap.open')).not.toBeNull();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(view.container.querySelector('.inspector-wrap.open')).toBeNull();
});

it('focuses and scrolls to the problem list when its map marker is selected', () => {
  const project = createEmptyProject('project', 'guest'), sheet = project.sheets[0]!, entityId = sheet.nodes[1]!.id;
  const loss = createMapProblem(project, { projectId: project.id, sheetId: sheet.id, entityId, id: 'problem' }, { observation: 'Очередь', mudaType: 'Ожидание', hypothesis: '' });
  render(<EditorView losses={[loss]} numericDraftCache={new Map()} numericDraftScope="editor" sheet={sheet} availableSheets={[sheet]} onLevel={vi.fn()} analysis={analyzeSheet(sheet)} readOnly={false} vsm={false} selected={entityId} selectedIds={[entityId]} onSelect={vi.fn()} onCopy={vi.fn()} onPaste={vi.fn()} canPaste={false} onSheetChange={vi.fn()} onEdit={async () => {}} onUndo={vi.fn()} onRedo={vi.fn()} onLoss={vi.fn()} onMetrics={vi.fn()} onDraft={vi.fn()} viewport={{ x: 0, y: 0, scale: 1 }} onViewport={vi.fn()} />);
  const problems = screen.getByRole('region', { name: 'Проблемы объекта' });
  problems.scrollIntoView = vi.fn();
  fireEvent.click(screen.getByRole('button', { name: /^Проблема №1,/ }));
  expect(document.activeElement).toBe(problems);
  expect(problems.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
});
