// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ApiClient } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import type { ProcessSheet } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { ShiftTab } from './ShiftTab';

afterEach(cleanup);

function setup() {
  const project = createEmptyProject('project', 'guest', 'Поток');
  let sheet = project.sheets[0]!;
  sheet.nodes[0]!.stockQty = 100; sheet.shiftConfig.timeUnitConfirmed = true; sheet.shiftConfig.marksMode = 'manual';
  sheet.manualMarks = Array.from({ length: 10 }, (_, index) => ({ minute: (index + 1) * 2, plan: index + 1,
    fact: index === 0 ? 2 : 10, reason: '' }));
  const writes: { update: (value: ProcessSheet) => void; resolve(): void; reject(error: Error): void }[] = [];
  const props: MetricsViewProps = { project, sheet, analysis: analyzeSheet(sheet), analyses: {}, readOnly: false,
    role: 'guest', online: true, api: new ApiClient({ fetch: vi.fn() }),
    onEdit: vi.fn(update => new Promise<void>((resolve, reject) => { writes.push({ update, resolve, reject }); })),
    onSheetChange: vi.fn(), onBack: vi.fn(), onFocus: vi.fn(), onSaveLoss: vi.fn(async () => {}), onDeleteLoss: vi.fn(async () => {}),
    onAddSheet: vi.fn(async () => {}), onSetBaseline: vi.fn(async () => {}), onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'run' })),
  };
  const view = render(<ShiftTab {...props} stale={false} />);
  return { writes, props, field: () => screen.getByLabelText<HTMLInputElement>('Факт на 2 мин'),
    plus: () => screen.getByRole<HTMLButtonElement>('button', { name: 'Увеличить факт на 2 мин' }),
    saved: () => sheet.manualMarks[0]!.fact,
    async finish(index: number) { await act(async () => {
      const write = writes[index]!; const next = structuredClone(sheet); write.update(next); sheet = next;
      view.rerender(<ShiftTab {...props} sheet={sheet} analysis={analyzeSheet(sheet)} stale={false} />);
      write.resolve();
    }); },
    async fail(index: number) { await act(async () => { writes[index]!.reject(new Error('Не удалось сохранить факт')); }); },
  };
}

it('increments the visible draft after blur even when its save is still queued', async () => {
  const ui = setup();
  fireEvent.change(ui.field(), { target: { value: '5' } }); fireEvent.blur(ui.field());
  fireEvent.click(ui.plus());
  expect(ui.field().value).toBe('6');
  await ui.finish(0); await ui.finish(1);
  expect(ui.saved()).toBe(6); expect(ui.field().value).toBe('6');
});

it.each(['-', '', 'bad'])('does not replace invalid raw fact %j with a step from the saved number', value => {
  const ui = setup();
  fireEvent.change(ui.field(), { target: { value } }); fireEvent.blur(ui.field());
  expect(ui.plus().disabled).toBe(true);
  fireEvent.click(ui.plus());
  expect(ui.writes).toHaveLength(0); expect(ui.field().value).toBe(value);
});

it('retains a failed step, retries it and ignores an older save failure', async () => {
  const ui = setup();
  fireEvent.change(ui.field(), { target: { value: '5' } }); fireEvent.blur(ui.field());
  fireEvent.click(ui.plus());
  await ui.fail(0);
  expect(ui.field().value).toBe('6'); expect(ui.field().getAttribute('aria-invalid')).toBe('false');
  await ui.fail(1);
  expect(ui.field().value).toBe('6'); expect(ui.field().getAttribute('aria-invalid')).toBe('true');
  fireEvent.keyDown(ui.field(), { key: 'Enter' });
  await ui.finish(2);
  expect(ui.saved()).toBe(6); expect(ui.field().getAttribute('aria-invalid')).toBe('false');
});

it('preserves a newer draft and Escape across a pending step acknowledgement', async () => {
  const ui = setup();
  fireEvent.click(ui.plus());
  fireEvent.change(ui.field(), { target: { value: '8' } });
  await ui.finish(0);
  expect(ui.field().value).toBe('8');
  fireEvent.keyDown(ui.field(), { key: 'Escape' });
  expect(ui.field().value).toBe('3'); expect(ui.saved()).toBe(3);
});

it('does not restore a failed pending step after Escape cancels its draft', async () => {
  const ui = setup();
  fireEvent.click(ui.plus());
  fireEvent.keyDown(ui.field(), { key: 'Escape' });
  expect(ui.field().value).toBe('2');
  await ui.fail(0);
  expect(ui.field().value).toBe('2'); expect(ui.field().getAttribute('aria-invalid')).toBe('false');
});
