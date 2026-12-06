// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { MetricsView } from './MetricsView';
import type { MetricsDraftCache, MetricsTab, MetricsViewProps } from './types';

afterEach(cleanup);
const TAB_NAMES = ['Сводка, БКИЗП и сравнение смен', 'Прогон смены и НЗП', 'Потери · 5 почему · Исикава · 8D'];
function fixture() {
  const project = createEmptyProject('metrics-project', 'guest', 'Технологический процесс');
  const sheet = project.sheets[0]!;
  sheet.nodes.find(node => node.kind === 'warehouse')!.stockQty = 10;
  sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.shiftConfig.marksMode = 'manual';
  sheet.manualMarks = [{ minute: 2, plan: 1, fact: 1, reason: '' }];
  const analysis = analyzeSheet(sheet);
  const cache: MetricsDraftCache = { numeric: new Map(), losses: new Map(), pending: new Map(), lossViews: new Map() };
  const props: MetricsViewProps = {
    project, sheet, analysis, analyses: { [sheet.id]: analysis }, draftCache: cache,
    readOnly: false, role: 'guest', online: false,
    api: new ApiClient({ fetch: async () => { throw new Error('Metrics composition must stay local.'); } }),
    onEdit: vi.fn(async update => { update(sheet); }),
    onSheetChange: vi.fn(), onBack: vi.fn(), onFocus: vi.fn(), onSaveLoss: vi.fn(async () => {}),
    onDeleteLoss: vi.fn(async () => {}), onAddSheet: vi.fn(async () => {}), onSetBaseline: vi.fn(async () => {}),
    onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'unused' })),
  };
  const at = (activeTab: MetricsTab): MetricsViewProps => ({ ...props, activeTab });
  return { props, cache, at };
}

describe('original Metrics and Infocenter composition', () => {
  it.each(['summary', 'shift', 'losses'] as const)('keeps a single complete metrics header on the %s tab', page => {
    const ui = fixture();
    render(<MetricsView {...ui.at(page)} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Метрики и Инфоцентр' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '← К схеме' }));
    expect(ui.props.onBack).toHaveBeenCalledOnce();
    expect(screen.getAllByRole('combobox', { name: 'Активный лист' })).toHaveLength(1);
    expect(screen.getByRole('combobox', { name: 'Срез' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /Подтверждаю: время в секундах/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Тест: 0 изделий (div/0)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Предложить оптимизацию' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Запустить прогон приёмки' })).toBeTruthy();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(TAB_NAMES);
  });

  it('places the five lettered BKIZP controls before the four KPI actions', () => {
    const ui = fixture(); render(<MetricsView {...ui.at('summary')} />);
    const bkizp = screen.getByRole('region', { name: 'Стенд БКИЗП' });
    for (const letter of ['Б', 'К', 'И', 'З', 'П']) expect(within(bkizp).getByText(letter, { selector: 'b' })).toBeTruthy();
    const kpis = screen.getByLabelText('Краткий итог листа');
    expect(within(kpis).getAllByRole('button')).toHaveLength(4);
    expect(bkizp.compareDocumentPosition(kpis) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const comparison = screen.getByRole('heading', { name: 'Было → Стало' }).closest('section')!;
    expect(comparison.querySelector('#mx-finance')).toBeTruthy();
    expect(screen.getByRole('combobox', { name: 'Было: базовый лист' })).toBeTruthy();
  });

  it('keeps the comparison shortcut inline with navigation and reveals a selected tab after parent acknowledgement', () => {
    const ui = fixture();
    const view = render(<MetricsView {...ui.at('summary')} />);
    const tabs = screen.getByRole('tablist', { name: 'Разделы Метрик и Инфоцентра' });
    const jump = screen.getByRole('button', { name: 'К сравнению' });
    expect(tabs.parentElement).toBe(jump.parentElement);
    const comparison = screen.getByRole('heading', { name: 'Было → Стало' }).closest('section')!;
    fireEvent.click(jump);
    expect(document.activeElement).toBe(comparison);
    const losses = screen.getByRole('tab', { name: TAB_NAMES[2] });
    const reveal = vi.fn(); losses.scrollIntoView = reveal;
    view.rerender(<MetricsView {...ui.at('losses')} />);
    expect(reveal).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' });
    expect(losses.tabIndex).toBe(0);
    expect(screen.getByRole('tab', { name: TAB_NAMES[0] }).tabIndex).toBe(-1);
  });

  it('requests tab navigation while keeping the controlled tab until the parent acknowledges it', () => {
    const ui = fixture(), onTabChange = vi.fn();
    const view = render(<MetricsView {...ui.at('summary')} onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole('tab', { name: TAB_NAMES[1] }));
    expect(onTabChange).toHaveBeenLastCalledWith('shift');
    expect(screen.getByRole('tab', { name: TAB_NAMES[0] }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('region', { name: 'Отметки смены: план, факт и причины' })).toBeNull();
    view.rerender(<MetricsView {...ui.at('shift')} onTabChange={onTabChange} />);
    const shift = screen.getByRole('tab', { name: TAB_NAMES[1] });
    fireEvent.keyDown(shift, { key: 'End' });
    expect(onTabChange).toHaveBeenLastCalledWith('losses');
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: TAB_NAMES[2] }));
    expect(shift.getAttribute('aria-selected')).toBe('true');
  });

  it('opens inventory when the inventory KPI is selected from the summary', () => {
    const ui = fixture(), onTabChange = vi.fn();
    const view = render(<MetricsView {...ui.at('summary')} onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole('button', { name: /НЗП без метизов/ }));
    expect(onTabChange).toHaveBeenLastCalledWith('shift');

    view.rerender(<MetricsView {...ui.at('shift')} onTabChange={onTabChange} />);
    expect(screen.getByRole('region', { name: 'Бланк НЗП' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Запасы (НЗП)' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps inventory as a full-width submode of the second tab and retains hidden drafts across all tabs', () => {
    const ui = fixture(), validity = vi.fn();
    const view = render(<MetricsView {...ui.at('shift')} onDraftValidityChange={validity} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Факт на 2 мин' }), { target: { value: '-' } });
    fireEvent.click(screen.getByRole('button', { name: 'Запасы (НЗП)' }));
    expect(screen.getByRole('region', { name: 'Бланк НЗП' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Отметки смены: план, факт и причины' })).toBeNull();
    expect(screen.queryByRole('tab', { name: /^НЗП$/ })).toBeNull();
    expect(validity).toHaveBeenLastCalledWith(false);
    view.rerender(<MetricsView {...ui.at('losses')} onDraftValidityChange={validity} />);
    fireEvent.click(screen.getByRole('button', { name: /Новое наблюдение/ }));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Ожидание у рабочего места' } });
    view.rerender(<MetricsView {...ui.at('summary')} onDraftValidityChange={validity} />);
    expect(screen.getByText(/Есть незавершённый числовой ввод/)).toBeTruthy();
    view.rerender(<MetricsView {...ui.at('shift')} onDraftValidityChange={validity} />);
    expect(screen.getByRole('region', { name: 'Бланк НЗП' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Хронометраж' }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'Факт на 2 мин' }).value).toBe('-');
    view.rerender(<MetricsView {...ui.at('losses')} onDraftValidityChange={validity} />);
    expect(screen.getByLabelText<HTMLTextAreaElement>('Наблюдение').value).toBe('Ожидание у рабочего места');
    expect([...ui.cache.numeric.values()].some(draft => draft.dirty && draft.text === '-')).toBe(true);
    expect([...ui.cache.losses.values()].some(value => value.dirty && value.draft.observation === 'Ожидание у рабочего места')).toBe(true);
  });

  it('keeps reload unsafe for a pending write even after Escape and switching into inventory', async () => {
    const ui = fixture(); let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    ui.props.onEdit = async update => { await pending; update(ui.props.sheet); };
    const safety = vi.fn();
    const view = render(<MetricsView {...ui.at('summary')} onReloadSafetyChange={safety} />);
    const field = screen.getByLabelText('Несчастные случаи');
    fireEvent.change(field, { target: { value: '1' } }); fireEvent.blur(field); fireEvent.keyDown(field, { key: 'Escape' });
    view.rerender(<MetricsView {...ui.at('shift')} onReloadSafetyChange={safety} />);
    fireEvent.click(screen.getByRole('button', { name: 'Запасы (НЗП)' }));
    expect(ui.cache.numeric.size).toBe(0);
    expect([...ui.cache.pending!.values()]).toEqual([1]);
    expect(safety).toHaveBeenLastCalledWith(`metrics:${ui.props.project.id}:${ui.props.sheet.id}`, false);
    await act(async () => { finish(); await pending; });
    expect(ui.cache.pending!.size).toBe(0);
    expect(safety).toHaveBeenLastCalledWith(`metrics:${ui.props.project.id}:${ui.props.sheet.id}`, true);
    expect(within(screen.getByRole('region', { name: 'Бланк НЗП' })).getByRole('table')).toBeTruthy();
  });
});
