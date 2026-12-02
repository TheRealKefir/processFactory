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
    onSelect: vi.fn(), onCopy: vi.fn(), onPaste: vi.fn(), canPaste: false, onSheetChange: vi.fn(), onEdit: async () => {},
    onUndo: vi.fn(), onRedo: vi.fn(), onLoss: options.onLoss ?? vi.fn(), onMetrics: vi.fn(), onDraft: vi.fn(),
    viewport: { x: 0, y: 0, scale: 1 }, onViewport: vi.fn() };
  return { ...render(<EditorView {...props} />), props };
}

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
