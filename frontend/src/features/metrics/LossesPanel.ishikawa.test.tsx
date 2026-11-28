// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import type { MetricsViewProps } from './types';
import { LossesPanel } from './LossesPanel';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

function setup(initial?: Partial<MetricsViewProps['project']['losses'][number]>, readOnly = false) {
  const project = createEmptyProject('project', 'guest', 'Поток', '2026-11-28T00:00:00Z');
  const sheet = project.sheets[0]!;
  const analysis = analyzeSheet(sheet);
  const props: MetricsViewProps & { onOptimize(): void; onStatus(message: string): void } = {
    project, sheet, analysis, analyses: { [sheet.id]: analysis }, readOnly, role: readOnly ? 'checker' : 'guest', online: true,
    api: {} as MetricsViewProps['api'], onEdit: vi.fn(async () => {}), onSheetChange: vi.fn(), onBack: vi.fn(), onFocus: vi.fn(),
    onSaveLoss: vi.fn(async () => {}), onDeleteLoss: vi.fn(async () => {}), onAddSheet: vi.fn(async () => {}), onSetBaseline: vi.fn(async () => {}),
    initialLossId: initial ? 'loss' : undefined, onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'run' })), onOptimize: vi.fn(), onStatus: vi.fn(),
  };
  if (initial) project.losses = [{ id: 'loss', sheetId: sheet.id, nodeOrEdgeId: sheet.nodes[1]!.id, nodeTitle: sheet.nodes[1]!.title,
    mudaType: 'Ожидание', observation: 'Наблюдение', whys: [], rootWhyIndex: -1,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft', ...initial }];
  render(<LossesPanel {...props} />);
  return props;
}

function openIshikawa() {
  fireEvent.change(screen.getByLabelText('Объект схемы'), { target: { value: 'sheet_1_op_1' } });
  fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Очередь у операции' } });
  fireEvent.click(screen.getByRole('button', { name: 'К анализу причины' }));
  fireEvent.click(screen.getByRole('button', { name: 'Исикава (6М)' }));
}

function enterBranch(branch: string, value: string) {
  fireEvent.change(screen.getByRole('textbox', { name: new RegExp(branch) }), { target: { value } });
}

function selectBranch(branch: string) {
  fireEvent.click(screen.getByRole('radio', { name: `Это корень: ${branch}` }));
}

function openD4() {
  fireEvent.click(screen.getByRole('button', { name: 'К действию 8D' }));
}

describe('direct Ishikawa root selection', () => {
  it('uses a 6M root with five why entries intact and allows D5 action', async () => {
    const whys = ['Вопрос 1', 'Вопрос 2', 'Вопрос 3', 'Вопрос 4', 'Вопрос 5'];
    const props = setup({ whys, rootWhyIndex: 2 });
    openIshikawa();
    enterBranch('Методы', 'Нет стандарта передачи');
    selectBranch('Методы');
    openD4();

    expect(screen.getByText('Методы: Нет стандарта передачи')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('D5–D6. Одно действие на смену'), { target: { value: 'Ввести стандарт' } });
    fireEvent.click(screen.getByRole('button', { name: 'Применить к этой схеме' }));

    await waitFor(() => expect(props.onSaveLoss).toHaveBeenCalledWith(expect.objectContaining({
      whys, rootWhyIndex: -1, rootIshikawaBranch: 'Методы',
      ishikawa6M: expect.objectContaining({ Методы: 'Нет стандарта передачи' }), status: 'applied',
    })));
  });

  it('allows a direct 6M root with no why entries', async () => {
    const props = setup();
    openIshikawa();
    enterBranch('Материалы', 'Поставка приходит после смены');
    selectBranch('Материалы');
    openD4();
    expect(screen.getByText('Материалы: Поставка приходит после смены')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    await waitFor(() => expect(props.onSaveLoss).toHaveBeenCalledWith(expect.objectContaining({
      whys: [], rootWhyIndex: -1, rootIshikawaBranch: 'Материалы',
    })));
  });

  it('does not select a root when a branch is only typed', () => {
    setup();
    openIshikawa();
    enterBranch('Методы', 'Нет стандарта передачи');
    openD4();
    expect(screen.getByText('Отметьте коренную причину на шаге 2.')).toBeTruthy();
  });

  it('clears only the selected root when its branch changes', () => {
    setup();
    openIshikawa();
    enterBranch('Методы', 'Нет стандарта передачи');
    selectBranch('Методы');
    enterBranch('Методы', 'Новый стандарт передачи');
    openD4();
    expect(screen.getByText('Отметьте коренную причину на шаге 2.')).toBeTruthy();
  });

  it('keeps a selected root when an unrelated branch changes', () => {
    setup();
    openIshikawa();
    enterBranch('Методы', 'Нет стандарта передачи');
    selectBranch('Методы');
    enterBranch('Оборудование', 'Ожидает ремонта');
    openD4();
    expect(screen.getByText('Методы: Нет стандарта передачи')).toBeTruthy();
  });

  it('preserves the selected root and both text sets when switching methods', () => {
    setup({ whys: ['Первый why'], rootWhyIndex: 0 });
    openIshikawa();
    enterBranch('Методы', 'Нет стандарта передачи');
    selectBranch('Методы');
    fireEvent.click(screen.getByRole('button', { name: '5 почему' }));
    expect((screen.getByRole('textbox', { name: 'Почему 1?' }) as HTMLTextAreaElement).value).toBe('Первый why');
    fireEvent.click(screen.getByRole('button', { name: 'Исикава (6М)' }));
    expect((screen.getByRole('textbox', { name: /Методы/ }) as HTMLTextAreaElement).value).toBe('Нет стандарта передачи');
    expect((screen.getByRole('radio', { name: 'Это корень: Методы' }) as HTMLInputElement).checked).toBe(true);
    openD4();
    expect(screen.getByText('Методы: Нет стандарта передачи')).toBeTruthy();
  });

  it('restores the persisted 6M selection when reopening a card', () => {
    setup({ whys: ['Независимый why'], rootWhyIndex: -1, rootIshikawaBranch: 'Методы',
      ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: 'Сохранённый стандарт', Среда: '', Измерения: '' } });
    fireEvent.click(screen.getByRole('button', { name: /2\. Причина/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Исикава (6М)' }));
    expect((screen.getByRole('radio', { name: 'Это корень: Методы' }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '5 почему' }));
    expect((screen.getByRole('textbox', { name: 'Почему 1?' }) as HTMLTextAreaElement).value).toBe('Независимый why');
  });

  it('clears a 6M source when a why root is selected', async () => {
    const props = setup({ whys: ['Причина из пяти why'], rootWhyIndex: -1, rootIshikawaBranch: 'Методы',
      ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: 'Старый способ', Среда: '', Измерения: '' } });
    fireEvent.change(screen.getByLabelText('Объект схемы'), { target: { value: 'sheet_1_op_1' } });
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Наблюдение' } });
    fireEvent.click(screen.getByRole('button', { name: 'К анализу причины' }));
    fireEvent.click(screen.getByRole('button', { name: '5 почему' }));
    fireEvent.click(screen.getByLabelText('Это корень'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    await waitFor(() => expect(props.onSaveLoss).toHaveBeenCalledWith(expect.objectContaining({
      rootWhyIndex: 0, rootIshikawaBranch: null, whys: ['Причина из пяти why'],
    })));
  });

  it('keeps legacy tagged text as an ordinary why root', () => {
    setup({ whys: ['Исикава (Методы): Нет стандарта передачи'], rootWhyIndex: 0,
      ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: 'Нет стандарта передачи', Среда: '', Измерения: '' } });
    fireEvent.change(screen.getByLabelText('Объект схемы'), { target: { value: 'sheet_1_op_1' } });
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Наблюдение' } });
    fireEvent.click(screen.getByRole('button', { name: 'К анализу причины' }));
    fireEvent.click(screen.getByRole('button', { name: 'Исикава (6М)' }));
    expect((screen.getByRole('radio', { name: 'Это корень: Методы' }) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'К действию 8D' }));
    expect(screen.getAllByText('Исикава (Методы): Нет стандарта передачи').some(element => element.tagName === 'P')).toBe(true);
  });

  it('clears the why selection when its text changes', () => {
    setup({ whys: ['Устаревшая формулировка'], rootWhyIndex: 0 });
    fireEvent.change(screen.getByLabelText('Объект схемы'), { target: { value: 'sheet_1_op_1' } });
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Наблюдение' } });
    fireEvent.click(screen.getByRole('button', { name: 'К анализу причины' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Почему 1?' }), { target: { value: 'Изменённая формулировка' } });
    openD4();
    expect(screen.getByText('Отметьте коренную причину на шаге 2.')).toBeTruthy();
  });

  it('does not allow a checker to select a 6M root', () => {
    setup(undefined, true);
    const radio = document.querySelector<HTMLInputElement>('input[aria-label="Это корень: Методы"]');
    expect(radio?.disabled).toBe(true);
  });
});
