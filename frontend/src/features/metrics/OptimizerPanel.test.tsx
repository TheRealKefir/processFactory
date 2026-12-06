// @vitest-environment jsdom
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ApiClient } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import type { MetricsViewProps } from './types';
import { OptimizerPanel } from './OptimizerPanel';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function setup(stale = false) {
  const project = createEmptyProject('project', 'guest', 'Поток'), sheet = project.sheets[0]!;
  sheet.nodes[0]!.stockQty = 100; sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.edges.forEach(edge => { edge.batchSize = 2; });
  const props: MetricsViewProps & { stale: boolean; onClose(): void; onStatus(message: string): void } = {
    project, sheet, analysis: analyzeSheet(sheet), analyses: {}, stale, readOnly: false, role: 'guest', online: true,
    api: new ApiClient({ fetch: vi.fn() }), onEdit: vi.fn(async () => {}), onSheetChange: vi.fn(), onBack: vi.fn(),
    onFocus: vi.fn(), onSaveLoss: vi.fn(async () => {}), onDeleteLoss: vi.fn(async () => {}), onAddSheet: vi.fn(async () => {}),
    onSetBaseline: vi.fn(async () => {}), onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'run' })),
    onClose: vi.fn(), onStatus: vi.fn(),
  };
  return props;
}

it('blocks optimizer preview and application while numeric input is unfinished', () => {
  const props = setup(true);
  render(<OptimizerPanel {...props} />);
  expect(screen.getByRole('alert').textContent).toMatch(/завершите.*ввод/i);
  expect(screen.queryByRole('region', { name: 'Предпросмотр оптимизации Было Стало' })).toBeNull();
  for (const name of ['Создать новый лист', 'Применить к текущему листу']) {
    const button = screen.queryByRole<HTMLButtonElement>('button', { name });
    expect(button === null || button.disabled).toBe(true);
    if (button) fireEvent.click(button);
  }
  expect(props.onEdit).not.toHaveBeenCalled(); expect(props.onAddSheet).not.toHaveBeenCalled();
});

it('requires a fresh confirmation after a dirty draft invalidates a confirmed preview', () => {
  const props = setup();
  const view = render(<OptimizerPanel {...props} />);
  const label = 'Подтверждаю технологическую выполнимость и проверку условий предложения';
  fireEvent.click(screen.getByLabelText(label));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Создать новый лист' }).disabled).toBe(false);
  view.rerender(<OptimizerPanel {...props} stale />);
  expect(screen.queryByRole('region', { name: 'Предпросмотр оптимизации Было Стало' })).toBeNull();
  view.rerender(<OptimizerPanel {...props} stale={false} />);
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: label }).checked).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Создать новый лист' }).disabled).toBe(true);
});

it('blocks an older preview after a sheet revision until it is explicitly refreshed and reconfirmed', () => {
  const props = setup();
  const view = render(<OptimizerPanel {...props} />);
  const label = 'Подтверждаю технологическую выполнимость и проверку условий предложения';
  fireEvent.click(screen.getByLabelText(label));
  const changed = structuredClone(props.sheet);
  changed.edges[0]!.batchSize = 3;
  view.rerender(<OptimizerPanel {...props} sheet={changed} />);
  expect(screen.getByRole('button', { name: 'Обновить просмотр' })).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: label }).checked).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Создать новый лист' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Обновить просмотр' }));
  expect(screen.queryByRole('button', { name: 'Обновить просмотр' })).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Создать новый лист' }).disabled).toBe(true);
  fireEvent.click(screen.getByLabelText(label));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Создать новый лист' }).disabled).toBe(false);
  expect(props.onAddSheet).not.toHaveBeenCalled();
});
