// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiClient } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import type { LossCase8D, ProcessSheet } from '../../types/domain';
import { MetricsView } from './MetricsView';
import { OptimizerPanel } from './OptimizerPanel';
import { LossesPanel } from './LossesPanel';
import type { MetricsDraftCache, MetricsViewProps } from './types';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null, '', '#'); });
function setup() {
  const project = createEmptyProject('p', 'guest', 'Поток', '2026-11-28T00:00:00Z');
  const sheet = project.sheets[0]!;
  sheet.nodes.find(node => node.kind === 'warehouse')!.stockQty = 3;
  const analysis = analyzeSheet(sheet);
  const props: MetricsViewProps = { project, sheet, analysis, analyses: { [sheet.id]: analysis }, readOnly: false,
    role: 'guest', online: true, api: new ApiClient({ fetch: vi.fn() }), onEdit: vi.fn(async (update: (value: ProcessSheet) => void) => update(sheet)),
    onSheetChange: vi.fn(), onBack: vi.fn(), onFocus: vi.fn(), onSaveLoss: vi.fn(async () => {}),
    onDeleteLoss: vi.fn(async () => {}), onAddSheet: vi.fn(async () => {}), onSetBaseline: vi.fn(async () => {}),
    onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'r' })),
  };
  return props;
}
function optimizationSetup() {
  const props = setup();
  props.sheet.shiftConfig.timeUnitConfirmed = true;
  props.sheet.edges.forEach(edge => { edge.batchSize = 2; });
  props.sheet.nodes[1]!.refSheetId = props.sheet.id;
  props.sheet.nodes[2]!.refSheetId = 'another-sheet';
  let edited: ProcessSheet | undefined;
  props.onEdit = vi.fn(async update => { edited = structuredClone(props.sheet); update(edited); });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  return { props, edited: () => edited };
}
function fillOptimizationLoss(props: MetricsViewProps) {
  fireEvent.change(screen.getByLabelText('Объект схемы'), { target: { value: props.sheet.nodes[1]!.id } });
  fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Ожидание передаточной партии' } });
  fireEvent.click(screen.getByRole('button', { name: 'К анализу причины' }));
  fireEvent.change(screen.getByLabelText('Почему 1?'), { target: { value: 'Передача крупными партиями' } });
  fireEvent.click(screen.getByLabelText('Это корень'));
  fireEvent.click(screen.getByRole('button', { name: 'К действию 8D' }));
  fireEvent.change(screen.getByLabelText('D5–D6. Одно действие на смену'), { target: { value: 'Передавать по одной детали' } });
  fireEvent.change(screen.getByLabelText('Связанная оптимизация'), { target: { value: 'pei_batch_1' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Подтверждаю технологическую выполнимость связанной оптимизации' }));
}
function expectOptimized(target: ProcessSheet | undefined, source: ProcessSheet, newSheet: boolean) {
  expect(target).toBeDefined();
  expect(target!.edges.map(edge => edge.batchSize)).toEqual([1, 1]);
  if (newSheet) expect(target!.id).not.toBe(source.id);
  else expect(target).toMatchObject({ id: source.id, name: source.name });
  expect(target!.nodes[1]!.refSheetId).toBe(target!.id);
  expect(target!.nodes[2]!.refSheetId).toBe('another-sheet');
}
function lossSetup() {
  const props = setup();
  const loss: LossCase8D = { id: 'loss-1', sheetId: props.sheet.id, nodeOrEdgeId: props.sheet.nodes[1]!.id,
    nodeTitle: 'Рабочее место', mudaType: 'Ожидание', observation: 'Первое наблюдение', whys: ['Передача партиями'], rootWhyIndex: 0,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: 'Передавать по одному', targetMetric: 'vpp', d8Standardization: '', status: 'draft', linkedOptimizationAction: 'custom' };
  props.project.losses = [loss, { ...structuredClone(loss), id: 'loss-2', observation: 'Второе наблюдение' }];
  return props;
}
describe('Metrics product workflows', () => {
  it('retains the controlled slice on a cold mount and when the parent restores another sheet scope', () => {
    const props = setup(), onSliceChange = vi.fn();
    const stationId = props.sheet.nodes[1]!.id;
    const other = { ...structuredClone(props.sheet), id: 'other', name: 'Другая смена' };
    props.project.sheets.push(other);
    const view = render(<MetricsView {...props} activeSlice={stationId} onSliceChange={onSliceChange} />);
    expect(onSliceChange).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Срез') as HTMLSelectElement).value).toBe(stationId);
    view.rerender(<MetricsView {...props} sheet={other} analysis={analyzeSheet(other)} activeSlice={stationId} onSliceChange={onSliceChange} />);
    expect(onSliceChange).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Срез') as HTMLSelectElement).value).toBe(stationId);
  });
  it.each([false, true])('focuses the actual sheet of an all-sheets loss for readOnly=%s', readOnly => {
    const props = lossSetup();
    props.readOnly = readOnly;
    const other = { ...structuredClone(props.sheet), id: 'other', name: 'Другая смена' };
    props.project.sheets.push(other); props.project.losses[0]!.sheetId = other.id;
    render(<MetricsView {...props} activeTab="losses" />);
    fireEvent.click(screen.getByLabelText('Все листы'));
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.click(screen.getByRole('button', { name: readOnly ? 'Показать выбранный объект на схеме' : 'Показать на схеме' }));
    expect(props.onFocus).toHaveBeenCalledWith(props.project.losses[0]!.nodeOrEdgeId, other.id);
  });
  it('retains all-sheets journal context when returning from a foreign loss spotlight', () => {
    const props = lossSetup(), draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    const other = { ...structuredClone(props.sheet), id: 'other', name: 'Другая смена' };
    props.project.sheets.push(other); props.project.losses[0]!.sheetId = other.id;
    const view = render(<MetricsView {...props} draftCache={draftCache} activeTab="losses" />);
    fireEvent.click(screen.getByLabelText('Все листы'));
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    view.unmount();
    render(<MetricsView {...props} draftCache={draftCache} activeTab="losses" />);
    expect((screen.getByLabelText('Все листы') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Первое наблюдение');
  });
  it('reports unsaved inactive 8D drafts for reload safety without marking calculations stale', () => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn(), onDraftValidityChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    const view = render(<MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} onDraftValidityChange={onDraftValidityChange} />);
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Несохранённое уточнение' } });
    fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
    expect(onDraftValidityChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByText(/Есть незавершённый числовой ввод/)).toBeNull();
    view.unmount();
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
    render(<MetricsView {...props} draftCache={draftCache} activeTab="summary" onReloadSafetyChange={onReloadSafetyChange} />);
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
  });
  it('keeps numeric persistence unsafe after Escape until the pending write resolves, including unmount', async () => {
    const props = setup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    props.onEdit = vi.fn(async update => { await saving; update(props.sheet); });
    const view = render(<MetricsView {...props} draftCache={draftCache} onReloadSafetyChange={onReloadSafetyChange} />);
    const field = screen.getByLabelText('Несчастные случаи');
    fireEvent.change(field, { target: { value: '2' } }); fireEvent.blur(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
    view.unmount();
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
    await act(async () => { finish(); await saving; });
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, true);
  });
  it.each([false, true])('acknowledges a durable numeric save across remount (before acknowledgement=%s)', async remountBeforeAcknowledgement => {
    const props = setup(), onReloadSafetyChange = vi.fn(), onDraftValidityChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    props.onEdit = async update => { await saving; update(props.sheet); };
    const component = () => <MetricsView {...props} draftCache={draftCache} onReloadSafetyChange={onReloadSafetyChange} onDraftValidityChange={onDraftValidityChange} />;
    const view = render(component());
    const field = screen.getByLabelText('Несчастные случаи');
    fireEvent.change(field, { target: { value: '2' } }); fireEvent.blur(field);
    view.unmount();
    if (remountBeforeAcknowledgement) render(component());
    await act(async () => { finish(); await saving; });
    expect(draftCache.numeric.size).toBe(0);
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, true);
    if (!remountBeforeAcknowledgement) render(component());
    expect((screen.getByLabelText('Несчастные случаи') as HTMLInputElement).value).toBe('2');
    expect(screen.queryByText(/Есть незавершённый числовой ввод/)).toBeNull();
    expect(onDraftValidityChange).toHaveBeenLastCalledWith(true);
  });
  it.each([false, true])('finishes a durable 8D save after unmount while retaining another draft (dirty=%s)', async otherDirty => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    props.onSaveLoss = vi.fn(async () => saving);
    const view = render(<MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} />);
    if (otherDirty) {
      fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
      fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Другое несохранённое уточнение' } });
    }
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Сохраняем первое' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    view.unmount();
    await act(async () => { finish(); await saving; });
    const cached = draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)!;
    expect(cached.draft.id).toBe('loss-2');
    expect(cached.drafts['loss-1']?.dirty ?? false).toBe(false);
    expect(cached.dirty).toBe(otherDirty);
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, !otherDirty);
  });
  it.each([true, false])('acknowledges a saved 8D revision in a panel remounted before SAVE completes (active=%s)', async active => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    props.onSaveLoss = async loss => { await saving; props.project.losses = props.project.losses.map(value => value.id === loss.id ? loss : value); };
    const component = () => <MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} />;
    const original = render(component());
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Сохраняем первое уточнение' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    original.unmount(); render(component());
    if (!active) fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    await act(async () => { finish(); await saving; });
    fireEvent.click(screen.getByRole('button', { name: active ? /Второе наблюдение/ : /Сохраняем первое уточнение/ }));
    const cached = draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)!;
    expect(cached.draft.id === 'loss-1' ? cached.dirty : cached.drafts['loss-1']?.dirty).toBe(false);
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, true);
  });
  it.each(['Новое уточнение', 'Сохраняем первое уточнение'])('preserves a newer 8D revision after SAVE acknowledgement, including ABA (%s)', async newer => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let finish!: () => void;
    const saving = new Promise<void>(resolve => { finish = resolve; });
    props.onSaveLoss = async loss => { await saving; props.project.losses = props.project.losses.map(value => value.id === loss.id ? loss : value); };
    const component = () => <MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} />;
    const original = render(component());
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Сохраняем первое уточнение' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    original.unmount(); render(component());
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Промежуточное уточнение' } });
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: newer } });
    await act(async () => { finish(); await saving; });
    expect(draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)).toMatchObject({ dirty: true, draft: { id: 'loss-1', observation: newer } });
    fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    expect(draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)?.drafts['loss-1']).toMatchObject({ dirty: true, draft: { observation: newer } });
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
  });
  it('preserves a pending 8D draft in a remounted panel when SAVE fails', async () => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let reject!: (error: Error) => void;
    const saving = new Promise<void>((_resolve, fail) => { reject = fail; });
    props.onSaveLoss = () => saving;
    const component = () => <MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} />;
    const original = render(component());
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Не сохранено' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    original.unmount(); render(component());
    await act(async () => reject(new Error('Storage unavailable')));
    fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    expect(draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)?.drafts['loss-1']).toMatchObject({ dirty: true, draft: { observation: 'Не сохранено' } });
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
  });
  it.each([
    { active: true, unmount: false, otherDirty: false },
    { active: true, unmount: false, otherDirty: true },
    { active: false, unmount: false, otherDirty: true },
    { active: true, unmount: true, otherDirty: false },
    { active: false, unmount: true, otherDirty: true },
  ])('removes only the deleted 8D draft (active=$active, unmount=$unmount, otherDirty=$otherDirty)', async ({ active, unmount, otherDirty }) => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let finish!: () => void;
    const deleting = new Promise<void>(resolve => { finish = resolve; });
    props.onDeleteLoss = async id => { await deleting; props.project.losses = props.project.losses.filter(loss => loss.id !== id); };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const component = () => <MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} />;
    const view = render(component());
    if (otherDirty) {
      fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
      fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Другое несохранённое уточнение' } });
    }
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Удаляем несохранённое уточнение' } });
    fireEvent.click(screen.getByRole('button', { name: 'Удалить карточку' }));
    if (!active) fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    if (unmount) view.unmount();
    await act(async () => { finish(); await deleting; });
    const cached = draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)!;
    expect(cached.draft.id).not.toBe('loss-1');
    expect(cached.drafts['loss-1']).toBeUndefined();
    if (active) {
      expect(cached).toMatchObject({ dirty: false, draft: { observation: '', nodeOrEdgeId: '' } });
      if (otherDirty) expect(cached.drafts['loss-2']).toMatchObject({ dirty: true, draft: { observation: 'Другое несохранённое уточнение' } });
    } else expect(cached).toMatchObject({ dirty: otherDirty, draft: { id: 'loss-2', observation: 'Другое несохранённое уточнение' } });
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, !otherDirty);
    if (unmount) render(component());
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe(active ? '' : 'Другое несохранённое уточнение');
    expect(screen.queryByRole('button', { name: /Первое наблюдение/ })).toBeNull();
    if (otherDirty) {
      fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
      expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Другое несохранённое уточнение');
    }
  });
  it.each([false, true])('keeps active and inactive 8D drafts when deletion fails (unmount=%s)', async unmount => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let reject!: (error: Error) => void;
    const deleting = new Promise<void>((_resolve, fail) => { reject = fail; });
    props.onDeleteLoss = () => deleting;
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const component = () => <MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} />;
    const view = render(component());
    fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Другое несохранённое уточнение' } });
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Неудалённое уточнение' } });
    const before = structuredClone(draftCache.losses.get(`${props.project.id}:${props.sheet.id}`));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить карточку' }));
    if (unmount) view.unmount();
    await act(async () => reject(new Error('Не удалось удалить')));
    expect(draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)).toEqual(before);
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, false);
    if (unmount) render(component());
    else expect(screen.getByRole('alert').textContent).toBe('Не удалось удалить');
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Неудалённое уточнение');
    fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Другое несохранённое уточнение');
  });
  it.each([true, false])('clears deleted input from a panel remounted before DELETE completes (active=%s)', async active => {
    const props = lossSetup(), onReloadSafetyChange = vi.fn();
    const draftCache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    let finish!: () => void;
    const deleting = new Promise<void>(resolve => { finish = resolve; });
    props.onDeleteLoss = async id => { await deleting; props.project.losses = props.project.losses.filter(loss => loss.id !== id); };
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const component = () => <MetricsView {...props} draftCache={draftCache} activeTab="losses" onReloadSafetyChange={onReloadSafetyChange} />;
    const original = render(component());
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Удаляем несохранённое уточнение' } });
    fireEvent.click(screen.getByRole('button', { name: 'Удалить карточку' }));
    original.unmount();
    const remounted = render(component());
    if (!active) {
      fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
      fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Другое несохранённое уточнение' } });
    }
    await act(async () => { finish(); await deleting; });
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe(active ? '' : 'Другое несохранённое уточнение');
    expect(draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)?.drafts['loss-1']).toBeUndefined();
    remounted.rerender(component());
    fireEvent.click(screen.getByRole('button', { name: '+ Новое наблюдение' }));
    const cached = draftCache.losses.get(`${props.project.id}:${props.sheet.id}`)!;
    expect(cached.draft.id).not.toBe('loss-1');
    expect(cached.drafts['loss-1']).toBeUndefined();
    expect(onReloadSafetyChange).toHaveBeenLastCalledWith(`metrics:${props.project.id}:${props.sheet.id}`, active);
    if (!active) {
      fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
      expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Другое несохранённое уточнение');
    }
  });
  it('opens the exact saved loss ID rather than creating a new card for the same object', () => {
    const props = lossSetup();
    render(<MetricsView {...props} initialLossId="loss-2" activeTab="losses" />);
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Второе наблюдение');
    expect(screen.getByRole('button', { name: /Второе наблюдение/ }).getAttribute('aria-pressed')).toBe('true');
    expect(props.onSaveLoss).not.toHaveBeenCalled();
  });
  it('preserves an existing dirty 8D draft when opening another exact map problem', () => {
    const props = lossSetup(), draftCache = { numeric: new Map(), losses: new Map() };
    const view = render(<MetricsView {...props} draftCache={draftCache} activeTab="losses" />);
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Незавершённый анализ первого' } });
    view.unmount();
    render(<MetricsView {...props} draftCache={draftCache} initialLossId="loss-2" activeTab="losses" />);
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Незавершённый анализ первого');
  });
  it('explains an orphaned binding when opening the exact loss from the journal', () => {
    const props = lossSetup(); props.project.losses[1]!.nodeOrEdgeId = 'deleted';
    render(<MetricsView {...props} initialLossId="loss-2" activeTab="losses" />);
    expect(screen.getByText(/Объект удалён/)).toBeTruthy();
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Второе наблюдение');
  });
  it('restores numeric drafts when the workspace remounts metrics', () => {
    const props = setup(); const draftCache = { numeric: new Map(), losses: new Map() };
    const view = render(<MetricsView {...props} draftCache={draftCache} />);
    fireEvent.change(screen.getByLabelText('Несчастные случаи'), { target: { value: '-' } });
    view.unmount(); render(<MetricsView {...props} draftCache={draftCache} />);
    expect((screen.getByLabelText('Несчастные случаи') as HTMLInputElement).value).toBe('-');
    expect(screen.getByText(/Есть незавершённый числовой ввод/)).toBeTruthy();
  });
  it('lets a checker compare sheets without persisting the baseline', () => {
    const props = setup(); props.readOnly = true; props.role = 'checker';
    const baseline = { ...structuredClone(props.sheet), id: 'baseline', name: 'Было' };
    props.project.sheets.push(baseline); props.analyses[baseline.id] = analyzeSheet(baseline);
    render(<MetricsView {...props} />);
    fireEvent.change(screen.getByLabelText('Было: базовый лист'), { target: { value: baseline.id } });
    expect(props.onSetBaseline).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Сравнение смен' })).toBeTruthy();
    expect(props.project.compareBaselineSheetId).toBeNull();
  });
  it.each([
    { label: 'К сравнению', targetId: 'mx-comparison' },
    { label: 'Расшифровка финансов', targetId: 'mx-finance' },
  ])('keeps the project route and focuses the target when opening $label', async ({ label, targetId }) => {
    const props = setup(); const route = `#project=${props.project.id}&sheet=${props.sheet.id}&view=metrics`;
    window.history.replaceState(null, '', route);
    render(<MetricsView {...props} />);
    const target = document.getElementById(targetId)!;
    target.scrollIntoView = vi.fn();
    await act(async () => { fireEvent.click(screen.getByText(label)); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(window.location.hash).toBe(route);
    expect(document.activeElement).toBe(target);
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  });
  it('captures checkbox, select and inventory text values before queued edits run', async () => {
    const props = setup();
    props.sheet.nzpItems = [{ id: 'part', name: 'Деталь', priceRub: 10, qtyStart: 0, qtyEnd: 2, isFastener: false }];
    let finish!: () => void;
    const gate = new Promise<void>(resolve => { finish = resolve; });
    props.onEdit = vi.fn(async update => { await gate; update(props.sheet); });
    const view = render(<MetricsView {...props} />);
    fireEvent.click(screen.getByLabelText(/Подтверждаю: время в секундах/));
    fireEvent.click(screen.getByRole('tab', { name: 'Прогон смены и НЗП' }));
    fireEvent.change(screen.getByLabelText('Источник отметок'), { target: { value: 'manual' } });
    fireEvent.click(screen.getByRole('button', { name: 'Запасы (НЗП)' }));
    fireEvent.change(screen.getByLabelText('Название позиции Деталь'), { target: { value: 'Комплектующий винт' } });
    fireEvent.click(screen.getByLabelText('Входит'));
    // An unrelated render restores the controlled DOM before the storage queue invokes its updater.
    view.rerender(<MetricsView {...props} />);
    await act(async () => { finish(); await Promise.all(vi.mocked(props.onEdit).mock.results.map(result => result.value)); });
    expect(props.sheet.shiftConfig).toMatchObject({ timeUnitConfirmed: true, marksMode: 'manual' });
    expect(props.sheet.nzpItems[0]).toMatchObject({ name: 'Комплектующий винт', isFastener: true });
  });
  it.each([false, true])('applies the optimizer to a %s new sheet without mutating its input', async newSheet => {
    const { props, edited } = optimizationSetup(); const source = structuredClone(props.sheet);
    const onClose = vi.fn();
    render(<OptimizerPanel {...props} onClose={onClose} onStatus={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Подтверждаю технологическую выполнимость и проверку условий предложения'));
    fireEvent.click(screen.getByRole('button', { name: newSheet ? 'Создать новый лист' : 'Применить к текущему листу' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const target = newSheet ? vi.mocked(props.onAddSheet).mock.calls[0]?.[0] : edited();
    expectOptimized(target, source, newSheet);
    expect(props.sheet).toEqual(source);
    expect(props.onEdit).toHaveBeenCalledTimes(newSheet ? 0 : 1);
    expect(props.onAddSheet).toHaveBeenCalledTimes(newSheet ? 1 : 0);
    if (newSheet) {
      expect(target!.name).toBe(`${source.name} — улучшение`);
      expect(props.onSetBaseline).toHaveBeenCalledWith(source.id);
      expect(props.onSheetChange).toHaveBeenCalledWith(target!.id);
    }
  });
  it.each([false, true])('applies a linked 8D optimization to a %s new sheet without mutating its input', async newSheet => {
    const { props, edited } = optimizationSetup(); const source = structuredClone(props.sheet);
    render(<LossesPanel {...props} onOptimize={vi.fn()} onStatus={vi.fn()} />);
    fillOptimizationLoss(props);
    fireEvent.click(screen.getByRole('button', { name: newSheet ? 'Создать новый лист (эксперимент)' : 'Применить к этой схеме' }));
    await waitFor(() => expect(props.onSaveLoss).toHaveBeenCalledWith(expect.objectContaining({
      status: 'applied', observation: 'Ожидание передаточной партии', linkedOptimizationAction: 'pei_batch_1',
    })));
    const target = newSheet ? vi.mocked(props.onAddSheet).mock.calls[0]?.[0] : edited();
    expectOptimized(target, source, newSheet);
    expect(props.sheet).toEqual(source);
    expect(props.onEdit).toHaveBeenCalledTimes(newSheet ? 0 : 1);
    expect(props.onAddSheet).toHaveBeenCalledTimes(newSheet ? 1 : 0);
    if (newSheet) {
      expect(target!.name).toBe(`${source.name} — эксперимент`);
      expect(props.onSetBaseline).toHaveBeenCalledWith(source.id);
      expect(props.onSheetChange).toHaveBeenCalledWith(target!.id);
    }
  });
  it('retains the inactive loss draft when switching sheets and returning', () => {
    const props = lossSetup(); const other = { ...structuredClone(props.sheet), id: 'other', name: 'Другая смена' };
    props.project.sheets.push(other);
    const view = render(<MetricsView {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Потери · 5 почему · Исикава · 8D' }));
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Уточнённое первое наблюдение' } });
    fireEvent.click(screen.getByRole('button', { name: /Второе наблюдение/ }));
    view.rerender(<MetricsView {...props} sheet={other} analysis={analyzeSheet(other)} />);
    view.rerender(<MetricsView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Уточнённое первое наблюдение');
  });
  it('retains the active loss draft when its journal entry is selected again', () => {
    const props = lossSetup(); render(<LossesPanel {...props} onOptimize={vi.fn()} onStatus={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Уточнение причины' } });
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Уточнение причины');
  });
  it('requires opening the loss sheet before applying a card from all sheets', async () => {
    const props = lossSetup(); const other = { ...structuredClone(props.sheet), id: 'other', name: 'Другая смена' };
    props.project.sheets.push(other); props.project.losses[0]!.sheetId = other.id;
    render(<LossesPanel {...props} onOptimize={vi.fn()} onStatus={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Все листы'));
    fireEvent.click(screen.getByRole('button', { name: /Первое наблюдение/ }));
    fireEvent.click(screen.getByRole('button', { name: '3. Действие 8D' }));
    const apply = screen.getByRole('button', { name: 'Применить к этой схеме' });
    const experiment = screen.getByRole('button', { name: 'Создать новый лист (эксперимент)' });
    expect((apply as HTMLButtonElement).disabled).toBe(true);
    expect((experiment as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(apply); fireEvent.click(experiment);
    expect(props.onEdit).not.toHaveBeenCalled(); expect(props.onAddSheet).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Уточнённая потеря другой смены' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    await waitFor(() => expect(props.onSaveLoss).toHaveBeenCalledWith(expect.objectContaining({
      sheetId: other.id, status: 'draft', observation: 'Уточнённая потеря другой смены',
    })));
    fireEvent.click(screen.getByRole('button', { name: 'Перейти к листу карточки' }));
    expect(props.onSheetChange).toHaveBeenCalledWith(other.id);
  });
  it('exposes acceptance in the header and labels guest checks as local', () => {
    const props = setup(); render(<MetricsView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Запустить прогон приёмки' }));
    expect(screen.getByRole('dialog', { name: 'Локальная предварительная проверка' })).toBeTruthy();
    expect(props.onSaveRun).not.toHaveBeenCalled();
    expect(screen.getByText('Лимит ВПП')).toBeTruthy();
  });
  it('keeps unknown supply separate from a zero-output div/0', () => {
    const props = setup(); delete props.sheet.nodes.find(node => node.kind === 'warehouse')!.stockQty;
    props.analysis = analyzeSheet(props.sheet); render(<MetricsView {...props} />);
    expect(screen.getByText(/Выпуск не задан или расчёт недоступен/)).toBeTruthy();
    expect(screen.queryByText('Нулевой выпуск: себестоимость единицы не рассчитана (div/0).')).toBeNull();
  });
  it('uses local checker zero preview without persisting a mutation', () => {
    const props = setup(); props.readOnly = true; props.role = 'checker'; render(<MetricsView {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Тест: 0 изделий (div/0)' }));
    expect(props.onEdit).not.toHaveBeenCalled();
    expect(screen.getByText('Нулевой выпуск: себестоимость единицы не рассчитана (div/0).')).toBeTruthy();
  });
  it('preserves incomplete numeric input and marks the results stale until corrected', async () => {
    const props = setup(); render(<MetricsView {...props} />);
    const field = screen.getByLabelText('Несчастные случаи', { selector: 'input' });
    fireEvent.change(field, { target: { value: '-' } }); fireEvent.blur(field);
    expect((field as HTMLInputElement).value).toBe('-');
    expect(screen.getByText(/Есть незавершённый числовой ввод/)).toBeTruthy();
    expect(props.onEdit).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '0' } }); fireEvent.blur(field);
    await waitFor(() => expect(screen.queryByText(/Есть незавершённый числовой ввод/)).toBeNull());
    expect(props.onEdit).toHaveBeenCalledOnce();
  });
  it('retains a new 8D draft when switching metrics tabs and saves the inherited observation', () => {
    const props = setup(); render(<MetricsView {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Потери · 5 почему · Исикава · 8D' }));
    fireEvent.change(screen.getByLabelText('Объект схемы'), { target: { value: props.sheet.nodes[1]!.id } });
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Очередь перед станцией' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Сводка, БКИЗП и сравнение смен' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Потери · 5 почему · Исикава · 8D' }));
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Очередь перед станцией');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    expect(props.onSaveLoss).toHaveBeenCalledWith(expect.objectContaining({ observation: 'Очередь перед станцией', rootWhyIndex: -1, status: 'draft' }));
  });
  it('keeps fasteners visible while excluding them from the inventory total', () => {
    const props = setup(); props.sheet.nzpItems = [
      { id: 'part', name: 'Деталь', priceRub: 10, qtyStart: 0, qtyEnd: 2, isFastener: false },
      { id: 'screw', name: 'Винт', priceRub: 1, qtyStart: 0, qtyEnd: 600, isFastener: true },
    ]; props.analysis = analyzeSheet(props.sheet); render(<MetricsView {...props} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Прогон смены и НЗП' })); fireEvent.click(screen.getByRole('button', { name: 'Запасы (НЗП)' }));
    expect(screen.getByText('Итого: 2 шт · 20 ₽')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: 'Бланк НЗП' })).getByText('Метизы · не входит')).toBeTruthy();
  });
});
