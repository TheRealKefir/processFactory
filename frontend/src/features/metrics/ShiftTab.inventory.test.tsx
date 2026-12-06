// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import type { ProcessSheet } from '../../types/domain';
import { ShiftTab } from './ShiftTab';
import type { MetricsViewProps } from './types';

afterEach(cleanup);

function inventory() {
  const project = createEmptyProject('inventory-project', 'guest', 'НЗП');
  const sheet = project.sheets[0]!;
  const writes: { update(sheet: ProcessSheet): void; resolve(): void; reject(error: Error): void }[] = [];
  const props: MetricsViewProps = {
    project, sheet, analysis: analyzeSheet(sheet), analyses: {}, readOnly: false, role: 'guest', online: false,
    api: new ApiClient({ fetch: vi.fn() }),
    onEdit: update => {
      const promise = new Promise<void>((resolve, reject) => { writes.push({ update, resolve, reject }); });
      // The old implementation ignores the returned rejection. Keep that defect
      // observable through the form, rather than a test-runner unhandled error.
      void promise.catch(() => {});
      return promise;
    },
    onSheetChange: vi.fn(), onBack: vi.fn(), onFocus: vi.fn(), onSaveLoss: vi.fn(async () => {}),
    onDeleteLoss: vi.fn(async () => {}), onAddSheet: vi.fn(async () => {}), onSetBaseline: vi.fn(async () => {}),
    onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'unused' })),
  };
  render(<ShiftTab {...props} stale={false} />);
  fireEvent.click(screen.getByRole('button', { name: 'Запасы (НЗП)' }));
  const name = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Новая позиция' });
  const add = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Добавить позицию' });
  const submit = () => fireEvent.submit(name().closest('form')!);
  return { sheet, writes, name, add, submit };
}

describe('inventory addition acknowledgement', () => {
  it('retains the submitted name until persistence confirms success and prevents duplicate pending submits', async () => {
    const ui = inventory();
    fireEvent.change(ui.name(), { target: { value: 'Заготовка' } }); ui.submit();
    expect(ui.name().value).toBe('Заготовка');
    expect(ui.add().disabled).toBe(true);
    ui.submit();
    expect(ui.writes).toHaveLength(1);
    await act(async () => { ui.writes[0]!.update(ui.sheet); ui.writes[0]!.resolve(); });
    expect(ui.name().value).toBe('');
    expect(ui.sheet.nzpItems.at(-1)?.name).toBe('Заготовка');
    expect(ui.add().disabled).toBe(false);
  });

  it('keeps the name and inclusion choice after a rejected write and permits retry', async () => {
    const ui = inventory();
    fireEvent.change(ui.name(), { target: { value: 'Метизы М8' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Метизы$/ }));
    ui.submit();
    await act(async () => { ui.writes[0]!.reject(new Error('Не удалось записать НЗП')); });
    expect(ui.name().value).toBe('Метизы М8');
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /^Метизы$/ }).checked).toBe(true);
    expect(screen.getByRole('alert').textContent).toContain('Не удалось записать НЗП');
    expect(ui.add().disabled).toBe(false);
    ui.submit();
    expect(ui.writes).toHaveLength(2);
    await act(async () => { ui.writes[1]!.update(ui.sheet); ui.writes[1]!.resolve(); });
    expect(ui.sheet.nzpItems.at(-1)).toMatchObject({ name: 'Метизы М8', isFastener: true });
  });

  it('acknowledges only the submitted name when newer input is typed during the pending write', async () => {
    const ui = inventory();
    fireEvent.change(ui.name(), { target: { value: 'Первая заготовка' } }); ui.submit();
    fireEvent.change(ui.name(), { target: { value: 'Следующая заготовка' } });
    await act(async () => { ui.writes[0]!.update(ui.sheet); ui.writes[0]!.resolve(); });
    expect(ui.sheet.nzpItems.at(-1)?.name).toBe('Первая заготовка');
    expect(ui.name().value).toBe('Следующая заготовка');
    expect(ui.add().disabled).toBe(false);
  });
});
