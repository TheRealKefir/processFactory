// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { SummaryTab } from './SummaryTab';
import type { MetricsViewProps } from './types';
import type { ProcessSheet } from '../../types/domain';

afterEach(cleanup);
function fixture() {
  const project = createEmptyProject('presentation-project', 'guest', 'Поток');
  const sheet = project.sheets[0]!;
  sheet.nodes[0]!.stockQty = 100; sheet.shiftConfig.timeUnitConfirmed = true;
  const analysis = analyzeSheet(sheet);
  analysis.stationMetrics[0]!.loadPct = 375;
  const props: MetricsViewProps = {
    project, sheet, analysis, analyses: {}, readOnly: false, role: 'guest', online: false,
    api: new ApiClient({ fetch: vi.fn() }), onEdit: vi.fn(async () => {}), onSheetChange: vi.fn(), onBack: vi.fn(), onFocus: vi.fn(),
    onSaveLoss: vi.fn(async () => {}), onDeleteLoss: vi.fn(async () => {}), onAddSheet: vi.fn(async () => {}),
    onSetBaseline: vi.fn(async () => {}), onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'unused' })),
  };
  return props;
}

it('shows the full overload on a zero-based scale that extends beyond 200 percent', () => {
  const props = fixture(); render(<SummaryTab {...props} slice="" stale={false} onShift={vi.fn()} />);
  const chart = screen.getByRole('img', { name: /Загрузка РМ/ });
  expect(chart.getAttribute('data-orientation')).toBe('vertical');
  expect(chart.getAttribute('aria-label')).toContain('от 0 до 420 процентов');
  expect(within(chart).getByText('375 %')).toBeTruthy();
  const bar = chart.querySelector<HTMLElement>('.mx-yama-bar')!;
  expect(bar.style.height).toBeTruthy();
  const values = screen.getByRole('region', { name: 'Ямазуми: значения по рабочим местам' });
  expect(within(values).getByText('375')).toBeTruthy();
});

it('suppresses an unconfirmed takt percentage even when an older analysis has a numeric load', () => {
  const props = fixture(); props.sheet.shiftConfig.timeUnitConfirmed = false;
  render(<SummaryTab {...props} slice="" stale={false} onShift={vi.fn()} />);
  const chart = screen.getByRole('img', { name: /Загрузка РМ/ });
  expect(within(chart).queryByText('375 %')).toBeNull();
  expect(chart.querySelector('i')).toBeNull();
  const values = screen.getByRole('region', { name: 'Ямазуми: значения по рабочим местам' });
  expect(within(values).queryByText('375')).toBeNull();
  expect(screen.getByText('Подтвердите секунды для оценки такта.')).toBeTruthy();
});

it.each([false, true])('represents unknown or stale chart values without a zero bar (stale=%s)', stale => {
  const props = fixture(); props.analysis.stationMetrics.forEach(station => { station.loadPct = null; });
  render(<SummaryTab {...props} slice="" stale={stale} onShift={vi.fn()} />);
  const chart = screen.getByRole('img', { name: /Загрузка РМ/ });
  expect(chart.querySelector('.mx-yama-track')).toBeNull();
  expect(chart.textContent).toContain(stale ? 'Неактуально' : 'Загрузка не рассчитана');
});

it('keeps the baseline selector above Yamazumi and jumps to comparison after choosing a baseline', async () => {
  const props = fixture();
  const baseline = { ...structuredClone(props.sheet), id: 'baseline', name: 'Базовый лист' };
  props.project.sheets.push(baseline);
  const onSetBaseline = vi.fn(async () => {});
  render(<SummaryTab {...props} onSetBaseline={onSetBaseline} slice="" stale={false} onShift={vi.fn()} />);

  const selector = screen.getByRole('combobox', { name: 'Было: базовый лист' });
  const comparison = screen.getByRole('heading', { name: 'Было → Стало' }).closest('section')!;
  expect(comparison.contains(selector)).toBe(true);
  const scrollIntoView = vi.fn(); comparison.scrollIntoView = scrollIntoView;
  await act(async () => { fireEvent.change(selector, { target: { value: 'baseline' } }); await Promise.resolve(); });
  expect(onSetBaseline).toHaveBeenCalledWith('baseline');
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  expect(document.activeElement).toBe(comparison);
});

it('offers duplicate and empty-sheet actions when there is only one sheet', async () => {
  const props = fixture();
  const onAddSheet = vi.fn(async (_sheet: ProcessSheet) => {}), onSetBaseline = vi.fn(async (_id: string) => {}), onSheetChange = vi.fn((_id: string) => {});
  render(<SummaryTab {...props} onAddSheet={onAddSheet} onSetBaseline={onSetBaseline} onSheetChange={onSheetChange} slice="" stale={false} onShift={vi.fn()} />);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Дублировать для сравнения' })); });
  const duplicate = onAddSheet.mock.calls[0]![0];
  expect(duplicate.id).not.toBe(props.sheet.id);
  expect(duplicate.name).toBe(`${props.sheet.name} (сравнение)`);
  expect(onSetBaseline).toHaveBeenLastCalledWith(props.sheet.id);
  expect(onSheetChange).toHaveBeenLastCalledWith(duplicate.id);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Новый пустой лист' })); });
  expect(onAddSheet).toHaveBeenCalledTimes(2);
  expect(onAddSheet.mock.calls[1]![0].name).toBe('Новый лист');
  expect(onAddSheet.mock.calls[1]![0].nodes).toHaveLength(3);
});
