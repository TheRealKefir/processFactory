// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createEmptySheet } from '../../data/defaultConfigs';
import { analyzeSheet, computeInputHash } from '../../engine';
import type { EdgeBufferHistory } from '../../types/domain';
import { BufferPlayback, useBufferPlayback, type BufferPlaybackInput } from './BufferPlayback';

afterEach(cleanup);
function setup(): BufferPlaybackInput {
  const sheet = createEmptySheet('sheet'); sheet.nodes[0]!.stockQty = 0;
  const analysis = analyzeSheet(sheet), first = sheet.edges[0]!.id, second = sheet.edges[1]!.id;
  const state = (edgeId: string, readyQty = 0, inTransitQty = 0, receivedQty = 0) => ({ edgeId, readyQty, inTransitQty, receivedQty });
  const history: EdgeBufferHistory = { timelineVersion: 1, source: 'simulation', status: 'available',
    initial: [state(second), state(first)], changes: [
      { ...state(first, 2), timeSec: 0, observationSequence: 0, cause: 'release' },
      { ...state(first, 1, 1), timeSec: .125, observationSequence: 1, cause: 'transport_start' },
      { ...state(first, 1, 0, 1), timeSec: .125, observationSequence: 2, cause: 'transport_arrive' },
      { ...state(second, 4), timeSec: 1 / 3, observationSequence: 3, cause: 'release' },
    ], final: [state(first, 1, 0, 1), state(second, 4)] };
  analysis.simulation = { ...analysis.simulation!, horizonSec: 1.75, edgeBufferHistory: history };
  return { sheet, analysis, ownerKey: 'guest', projectId: 'project' };
}
function Harness(props: BufferPlaybackInput) {
  const viewer = useBufferPlayback(props);
  return <><BufferPlayback viewer={viewer} annotationCount={0} />
    <output data-testid="shared-slice">{JSON.stringify(viewer.open ? viewer.slice : null)}</output></>;
}
function openViewer() { const details = screen.getByText('Очереди DES').closest('details')!; details.open = true; fireEvent(details, new Event('toggle')); }
function openTable() { const details = screen.getByText(/Таблица очередей ·/).closest('details')!; details.open = true; fireEvent(details, new Event('toggle')); }

describe('read-only buffer playback', () => {
  it('starts closed, reads post-zero changes and joins rows by edge ID in sheet order', () => {
    const props = setup(), before = structuredClone(props); render(<Harness {...props} />);
    expect(screen.getByText('Очереди DES').closest('details')).not.toHaveAttribute('open');
    openViewer(); openTable();
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(within(rows[1]!).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['0', '2', '0']);
    expect(within(rows[2]!).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['0', '0', '0']);
    expect(screen.getByText('На карте 0 из 2 подписей. Все значения — в таблице очередей')).toBeTruthy();
    expect(props).toEqual(before);
  });
  it('uses unique strict event times, all coincident changes and exact fractional 0/H boundaries', () => {
    render(<Harness {...setup()} />); openViewer(); openTable();
    fireEvent.click(screen.getByRole('button', { name: 'Следующее время события' }));
    expect(screen.getByLabelText('Время модели, с')).toHaveValue('0,125');
    expect(screen.getByTestId('shared-slice').textContent).toContain('"receivedQty":1');
    fireEvent.click(screen.getByRole('button', { name: 'Следующее время события' }));
    expect(screen.getByLabelText('Время модели, с')).toHaveValue('0,3333333333333333');
    fireEvent.click(screen.getByRole('button', { name: 'Предыдущее время события' }));
    expect(screen.getByLabelText('Время модели, с')).toHaveValue('0,125');
    fireEvent.click(screen.getByRole('button', { name: 'В конец' }));
    expect(screen.getByLabelText('Время модели, с')).toHaveValue('1,75');
    expect(screen.getByRole('button', { name: 'В конец' })).toBeDisabled();
    fireEvent.keyDown(screen.getByLabelText('Выбрать время модели'), { key: 'Home' });
    expect(screen.getByLabelText('Время модели, с')).toHaveValue('0');
  });
  it('keeps an invalid local time separate from the applied slice and supports Enter/blur/Escape', () => {
    render(<Harness {...setup()} />); openViewer();
    const input = screen.getByLabelText('Время модели, с'); input.focus();
    fireEvent.change(input, { target: { value: '0,2' } }); fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveFocus(); expect(screen.getByText('Выбранный момент: 0,2 с')).toBeTruthy();
    fireEvent.change(input, { target: { value: '99' } }); fireEvent.blur(input);
    expect(input).toHaveAttribute('aria-invalid', 'true'); expect(input).toHaveValue('99');
    expect(screen.getByText('Выбранный момент: 0,2 с')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Escape' }); expect(input).toHaveValue('0,2');
    fireEvent.change(input, { target: { value: '-' } }); fireEvent.blur(input);
    fireEvent.change(screen.getByLabelText('Выбрать время модели'), { target: { value: '.5' } });
    expect(input).toHaveValue('0,5'); expect(input).toHaveAttribute('aria-invalid', 'false');
  });
  it.each(['owner', 'project', 'sheet', 'hash', 'engine'] as const)('resets time and its draft synchronously when %s changes', change => {
    const props = setup(), view = render(<Harness {...props} />); openViewer();
    fireEvent.click(screen.getByRole('button', { name: 'В конец' }));
    const next = structuredClone(props);
    if (change === 'owner') next.ownerKey = 'another-owner';
    if (change === 'project') next.projectId = 'another-project';
    if (change === 'sheet') next.sheet.id = 'another-sheet';
    if (change === 'hash') { next.sheet.nodes[0]!.stockQty = 1; next.analysis.calculationMetadata.inputHash = computeInputHash(next.sheet); }
    if (change === 'engine') next.analysis.calculationMetadata.engineVersion = '2.2.0-provisional';
    view.rerender(<Harness {...next} />);
    expect(screen.queryByDisplayValue('1,75')).toBeNull();
    if (!(screen.getByText('Очереди DES').closest('details') as HTMLDetailsElement).open) openViewer();
    expect(screen.getByLabelText('Время модели, с')).toHaveValue('0');
  });
  it.each(['not_recorded', 'limit_exceeded'] as const)('shows only the exact static final for %s', status => {
    const props = setup(), history = props.analysis.simulation!.edgeBufferHistory!;
    props.analysis.simulation!.edgeBufferHistory = { timelineVersion: 1, source: 'simulation', status, final: history.final };
    render(<Harness {...props} />); openViewer(); openTable();
    expect(screen.queryByLabelText('Выбрать время модели')).toBeNull();
    expect(screen.queryByRole('button', { name: 'В конец' })).toBeNull();
    expect(screen.getByRole('table')).toHaveAccessibleName('Буферы на конец расчёта: 1,75 с');
    expect(screen.getByTestId('shared-slice').textContent).toContain('"readyQty":4');
  });
  it.each(['legacy', 'unsupported', 'draft', 'mismatch', 'unknown-edge', 'bad-reader', 'invalid-model'] as const)('hides numbers honestly for %s', mode => {
    const props = setup();
    if (mode === 'legacy') delete props.analysis.simulation!.edgeBufferHistory;
    if (mode === 'unsupported') props.analysis.simulation = null;
    if (mode === 'draft') props.draftStale = true;
    if (mode === 'mismatch') props.analysis.calculationMetadata.inputHash = 'old';
    if (mode === 'invalid-model') props.analysis.isValid = false;
    if (mode === 'bad-reader') {
      const history = props.analysis.simulation!.edgeBufferHistory!;
      if (history.status === 'available') history.initial = null as unknown as typeof history.initial;
    }
    if (mode === 'unknown-edge') {
      const history = props.analysis.simulation!.edgeBufferHistory!;
      if (history.status === 'available') history.initial.push({ edgeId: 'foreign-edge', readyQty: 8, inTransitQty: 0, receivedQty: 0 });
    }
    render(<Harness {...props} />); openViewer();
    expect(screen.queryByLabelText('Выбрать время модели')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull(); expect(screen.getByTestId('shared-slice')).toHaveTextContent('null');
    expect(screen.getByText(mode === 'legacy' ? 'История очередей не сохранена' : mode === 'draft'
      ? 'Очереди приостановлены: завершите ввод или отмените его клавишей Escape' : mode === 'mismatch'
      ? 'Расчёт обновляется' : mode === 'unknown-edge' || mode === 'bad-reader' ? 'Не удалось показать очереди этого расчёта'
      : 'Очереди недоступны: завершите данные и проверьте диагностику', { selector: 'p' })).toBeTruthy();
  });
  it('supports a historical zero horizon without fake navigation', () => {
    const props = setup(); props.analysis.simulation!.horizonSec = 0;
    const history = props.analysis.simulation!.edgeBufferHistory!;
    if (history.status === 'available') history.changes = history.changes.filter(change => change.timeSec === 0);
    render(<Harness {...props} />); openViewer();
    expect(screen.getByText('Единственный момент: 0 с')).toBeTruthy();
    expect(screen.queryByRole('slider')).toBeNull(); expect(screen.queryByRole('button')).toBeNull();
  });
  it.each([false, true])('reads actual zero-supply post-zero buffers with explicit initial WIP=%s', initialWip => {
    const props = setup();
    if (initialWip) props.sheet.shiftConfig.initialWipByEdge = { [props.sheet.edges[0]!.id]: 2, [props.sheet.edges[1]!.id]: 3 };
    props.analysis = analyzeSheet(props.sheet);
    render(<Harness {...props} />); openViewer(); openTable();
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(within(rows[1]!).getAllByRole('cell').map(cell => cell.textContent)).toEqual(initialWip ? ['1', '0', '0'] : ['0', '0', '0']);
    expect(within(rows[2]!).getAllByRole('cell').map(cell => cell.textContent)).toEqual(['0', '0', '0']);
  });
  it('excludes ref navigation from numeric rows and N while keeping a valid DES route', () => {
    const props = setup(), ref = { ...props.sheet.nodes[1]!, id: 'ref', kind: 'ref' as const, refSheetId: 'other' };
    props.sheet.nodes.push(ref);
    props.sheet.edges.push({ ...props.sheet.edges[0]!, id: 'nav-in', to: ref.id }, { ...props.sheet.edges[1]!, id: 'nav-out', from: ref.id });
    props.analysis = analyzeSheet(props.sheet); expect(props.analysis.isValid).toBe(true);
    render(<Harness {...props} />); openViewer(); openTable();
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByText('На карте 0 из 2 подписей. Все значения — в таблице очередей')).toBeTruthy();
    expect(screen.getByText('Навигационные связи не участвуют в DES.')).toBeTruthy();
    expect(document.querySelector('[data-buffer-row="nav-in"]')).toBeNull();
    expect(document.querySelector('[data-buffer-row="nav-out"]')).toBeNull();
  });
  it('keeps parallel edge values separate with ordered names and complete accessible IDs', () => {
    const props = setup(); props.sheet.edges.push({ ...props.sheet.edges[0]!, id: 'parallel-edge' });
    props.analysis = analyzeSheet(props.sheet);
    render(<Harness {...props} />); openViewer(); openTable();
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(4);
    expect(screen.getByRole('rowheader', { name: /переход 1.*ID перехода/ })).toBeTruthy();
    expect(screen.getByRole('rowheader', { name: /переход 2.*ID перехода: parallel-edge/ })).toBeTruthy();
  });
  it('restores focus to a closed table summary instead of leaving it in hidden content', () => {
    render(<Harness {...setup()} />); openViewer(); openTable();
    const region = screen.getByRole('region', { name: 'Таблица очередей' }), details = region.closest('details')!;
    region.focus(); expect(region).toHaveFocus();
    details.open = false; fireEvent(details, new Event('toggle'));
    expect(details.querySelector('summary')).toHaveFocus();
  });
});
