// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import { createEmptyProject, createEmptySheet } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import type { ProcessSheet, ProjectDocument } from '../../types/domain';
import { MetricsView } from './MetricsView';
import type { MetricsDraftCache, MetricsViewProps } from './types';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function completeSheet(sheet: ProcessSheet) {
  sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.nodes.find(node => node.kind === 'warehouse')!.stockQty = 3;
}

function propsFor(project: ProjectDocument, sheet: ProcessSheet, cache: MetricsDraftCache,
  validity: (valid: boolean) => void, safety: (scope: string, safe: boolean) => void): MetricsViewProps {
  const analyses = Object.fromEntries(project.sheets.map(item => [item.id, analyzeSheet(item)]));
  return {
    project, sheet, analysis: analyses[sheet.id]!, analyses, draftCache: cache,
    readOnly: false, role: 'guest', online: false,
    api: new ApiClient({ fetch: async () => { throw new Error('This local draft scenario must not access the server.'); } }),
    onEdit: async update => { update(sheet); },
    onSheetChange: () => {}, onBack: () => {}, onFocus: () => {},
    onSaveLoss: async () => {}, onDeleteLoss: async () => {}, onAddSheet: async () => {},
    onSetBaseline: async () => {}, onSync: async () => {}, onSaveRun: async () => ({ id: 'unused' }),
    onDraftValidityChange: validity, onReloadSafetyChange: safety,
  };
}

describe('numeric calculation freshness is scoped to the current project and sheet', () => {
  it.each(['sheet', 'owner-cache'] as const)('reports invalidity again when changing dirty %s contexts', target => {
    const project = createEmptyProject('two-dirty-contexts', 'guest', 'Проект');
    const sheetA = project.sheets[0]!;
    const sheetB = target === 'sheet' ? createEmptySheet('sheet-b', 'Второй лист') : sheetA;
    completeSheet(sheetA); completeSheet(sheetB);
    if (target === 'sheet') project.sheets.push(sheetB);
    const cacheA: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    const cacheB = target === 'sheet' ? cacheA : { numeric: new Map(), losses: new Map() };
    const validity = vi.fn<(valid: boolean) => void>();
    const propsA = propsFor(project, sheetA, cacheA, validity, () => {});
    const propsB = propsFor(project, sheetB, cacheB, validity, () => {});
    const view = render(<MetricsView {...propsA} />);
    fireEvent.change(screen.getByLabelText('Несчастные случаи'), { target: { value: '-' } });
    view.rerender(<MetricsView {...propsB} />);
    fireEvent.change(screen.getByLabelText('Несчастные случаи'), { target: { value: '-' } });
    validity.mockClear(); // The shell resets its active-view guard during navigation.
    view.rerender(<MetricsView {...propsA} />);
    expect(screen.getByLabelText<HTMLInputElement>('Несчастные случаи').value).toBe('-');
    expect(screen.getByText(/Есть незавершённый числовой ввод/)).toBeTruthy();
    expect(validity).toHaveBeenCalledWith(false);
  });

  it('uses the new owner cache even when project and sheet IDs are unchanged', () => {
    const project = createEmptyProject('same-project', 'guest', 'Проект');
    const sheet = project.sheets[0]!;
    completeSheet(sheet);
    const cacheA: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    const cacheB: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    const validity = vi.fn<(valid: boolean) => void>();
    const propsA = propsFor(project, sheet, cacheA, validity, () => {});
    const propsB = propsFor(project, sheet, cacheB, validity, () => {});
    const view = render(<MetricsView {...propsA} />);
    fireEvent.change(screen.getByLabelText('Несчастные случаи'), { target: { value: '-' } });
    expect(validity).toHaveBeenLastCalledWith(false);
    view.rerender(<MetricsView {...propsB} />);
    expect(screen.getByLabelText<HTMLInputElement>('Несчастные случаи').value).toBe('0');
    expect(screen.queryByText(/Есть незавершённый числовой ввод/)).toBeNull();
    expect(validity).toHaveBeenLastCalledWith(true);
    expect([...cacheA.numeric.values()].some(draft => draft.dirty && draft.text === '-')).toBe(true);
  });

  it('does not resurrect A after its save acknowledges while B is active', async () => {
    const project = createEmptyProject('late-save-project', 'guest', 'Проект');
    const sheetA = project.sheets[0]!;
    const sheetB = createEmptySheet('sheet-b', 'Второй лист');
    completeSheet(sheetA); completeSheet(sheetB); project.sheets.push(sheetB);
    const cache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    const validity = vi.fn<(valid: boolean) => void>();
    const propsA = propsFor(project, sheetA, cache, validity, () => {});
    let finish!: () => void;
    const acknowledgement = new Promise<void>(resolve => { finish = resolve; });
    propsA.onEdit = async update => { update(sheetA); await acknowledgement; };
    const propsB = propsFor(project, sheetB, cache, validity, () => {});
    const view = render(<MetricsView {...propsA} />);
    const field = screen.getByLabelText('Несчастные случаи');
    fireEvent.change(field, { target: { value: '1' } }); fireEvent.blur(field);
    expect(validity).toHaveBeenLastCalledWith(false);
    view.rerender(<MetricsView {...propsB} />);
    await act(async () => { finish(); await acknowledgement; });
    expect(screen.queryByText(/Есть незавершённый числовой ввод/)).toBeNull();
    view.rerender(<MetricsView {...propsA} />);
    expect(screen.getByLabelText<HTMLInputElement>('Несчастные случаи').value).toBe('1');
    expect(screen.queryByText(/Есть незавершённый числовой ввод/)).toBeNull();
    expect(validity).toHaveBeenLastCalledWith(true);
    expect([...cache.numeric.values()].some(draft => draft.dirty)).toBe(false);
  });

  it.each([
    { transition: 'remount', target: 'sheet' },
    { transition: 'rerender', target: 'sheet' },
    { transition: 'remount', target: 'project' },
    { transition: 'rerender', target: 'project' },
  ] as const)('keeps clean $target calculations current after $transition while retaining the other draft for reload safety', async ({ transition, target }) => {
    const first = createEmptyProject('draft-project-a', 'guest', 'Первый проект');
    const sheetA = first.sheets[0]!;
    completeSheet(sheetA);
    const second = target === 'project' ? createEmptyProject('draft-project-b', 'guest', 'Второй проект') : first;
    const sheetB = target === 'project' ? second.sheets[0]! : createEmptySheet('sheet_2', 'Второй лист');
    completeSheet(sheetB);
    if (target === 'sheet') first.sheets.push(sheetB);
    // Project transitions deliberately reuse sheet_1 to catch sheet-only cache keys.
    const scopeA = `metrics:${first.id}:${sheetA.id}`;
    const scopeB = `metrics:${second.id}:${sheetB.id}`;
    const cache: MetricsDraftCache = { numeric: new Map(), losses: new Map() };
    const validity = vi.fn<(valid: boolean) => void>();
    const reloadScopes = new Map<string, boolean>();
    const safety = (scope: string, safe: boolean) => { reloadScopes.set(scope, safe); };
    const propsA = propsFor(first, sheetA, cache, validity, safety);
    const propsB = propsFor(second, sheetB, cache, validity, safety);
    let view = render(<MetricsView {...propsA} />);
    expect(screen.getByRole('button', { name: /^Выпуск годных/ }).querySelector('strong')!.textContent).toBe('3 шт');
    const fieldA = screen.getByLabelText<HTMLInputElement>('Несчастные случаи');
    fireEvent.change(fieldA, { target: { value: '-' } });
    fireEvent.blur(fieldA);
    expect(fieldA.value).toBe('-');
    expect(screen.getByText(/Есть незавершённый числовой ввод/)).toBeTruthy();
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(reloadScopes.get(scopeA)).toBe(false);

    if (transition === 'remount') { view.unmount(); view = render(<MetricsView {...propsB} />); }
    else view.rerender(<MetricsView {...propsB} />);

    expect(screen.getByLabelText<HTMLInputElement>('Несчастные случаи').value).toBe('0');
    await waitFor(() => expect(screen.queryByText(/Есть незавершённый числовой ввод/)).toBeNull());
    expect(validity).toHaveBeenLastCalledWith(true);
    expect(screen.getByRole('button', { name: /^Выпуск годных/ }).querySelector('strong')!.textContent).toBe('3 шт');
    expect(reloadScopes.get(scopeB)).toBe(true);
    // The workspace still knows that reloading would lose A's uncommitted input.
    expect(reloadScopes.get(scopeA)).toBe(false);
    expect([...reloadScopes.values()].every(Boolean)).toBe(false);

    if (transition === 'remount') { view.unmount(); view = render(<MetricsView {...propsA} />); }
    else view.rerender(<MetricsView {...propsA} />);
    expect(screen.getByLabelText<HTMLInputElement>('Несчастные случаи').value).toBe('-');
    expect(screen.getByText(/Есть незавершённый числовой ввод/)).toBeTruthy();
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(reloadScopes.get(scopeA)).toBe(false);
  });
});
