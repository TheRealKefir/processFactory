// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptySheet } from '../data/defaultConfigs';
import { Inspector } from '../features/editor/Inspector';
import type { ProcessSheet } from '../types/domain';
import { SettingsDialog } from './SettingsDialog';

const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
beforeAll(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
});
afterEach(cleanup);
afterAll(() => {
  if (originalShowModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

type EditSheet = (update: (sheet: ProcessSheet) => void) => Promise<void>;

function renderWithQueuedEdits(initial: ProcessSheet, ui: (sheet: ProcessSheet, onEdit: EditSheet) => ReactElement) {
  let sheet = initial;
  const pending: Array<{ update: (sheet: ProcessSheet) => void; resolve: () => void }> = [];
  const onEdit: EditSheet = update => new Promise<void>(resolve => { pending.push({ update, resolve }); });
  const view = render(ui(sheet, onEdit));
  return {
    async persist() {
      // A queued IndexedDB edit runs after React has restored controlled inputs.
      view.rerender(ui(sheet, onEdit));
      await act(async () => {
        await Promise.resolve();
        for (const job of pending.splice(0)) {
          const next = structuredClone(sheet);
          job.update(next);
          sheet = next;
          job.resolve();
        }
        view.rerender(ui(sheet, onEdit));
      });
      return sheet;
    },
  };
}

function settings(section: 'shift' | 'finance', sheet: ProcessSheet, onEdit: EditSheet) {
  const project = createEmptyProject('project', 'guest');
  project.sheets = [sheet];
  return <SettingsDialog section={section} sheet={sheet} project={project} readOnly={false}
    onEdit={onEdit} onRename={() => {}} onBaseline={() => {}} onClose={() => {}} onDraft={() => {}} />;
}

function inspector(sheet: ProcessSheet, selected: string | null, onEdit: EditSheet) {
  return <Inspector sheet={sheet} availableSheets={[sheet]} selected={selected} readOnly={false}
    onEdit={onEdit} onSelect={() => {}} onLoss={() => {}} onDraft={() => {}} />;
}

describe('controlled fields with queued sheet persistence', () => {
  it('persists the entered shift name after React restores the old input value', async () => {
    const harness = renderWithQueuedEdits(createEmptySheet('sheet'), (sheet, onEdit) => settings('shift', sheet, onEdit));
    const input = screen.getByLabelText<HTMLInputElement>('Название смены');
    fireEvent.change(input, { target: { value: 'Ночная смена' } });
    expect(input.value).toBe('Лист 1');
    const saved = await harness.persist();
    expect(saved.shiftConfig.shiftLabel).toBe('Ночная смена');
    expect(input.value).toBe('Ночная смена');
  });

  it.each([
    ['Подтверждаю: время в секундах', 'timeUnitConfirmed', true],
    ['Общий логист', 'singleSharedLogist', false],
    ['Учитывать начальный задел', 'initialPipelineWip', true],
  ] as const)('persists the new checkbox state for %s', async (label, key, expected) => {
    const harness = renderWithQueuedEdits(createEmptySheet('sheet'), (sheet, onEdit) => settings('shift', sheet, onEdit));
    const input = screen.getByLabelText<HTMLInputElement>(label);
    fireEvent.click(input);
    const saved = await harness.persist();
    expect(saved.shiftConfig[key]).toBe(expected);
    expect(input.checked).toBe(expected);
  });

  it.each([
    ['Период ставок', 'costPeriod', 'month'],
    ['Учёт затрат', 'costAccountingMode', 'rck_stand_provisional'],
    ['Учёт оборудования', 'depreciationMode', 'excluded_from_unit_cost'],
  ] as const)('persists the selected finance setting for %s', async (label, key, expected) => {
    const harness = renderWithQueuedEdits(createEmptySheet('sheet'), (sheet, onEdit) => settings('finance', sheet, onEdit));
    const input = screen.getByLabelText<HTMLSelectElement>(label);
    fireEvent.change(input, { target: { value: expected } });
    const saved = await harness.persist();
    expect(saved.finance[key]).toBe(expected);
    expect(input.value).toBe(expected);
  });

  it('persists disabling graph-derived resource counts', async () => {
    const harness = renderWithQueuedEdits(createEmptySheet('sheet'), (sheet, onEdit) => settings('finance', sheet, onEdit));
    const input = screen.getByLabelText<HTMLInputElement>('Выводить ресурсы из графа');
    fireEvent.click(input);
    const saved = await harness.persist();
    expect(saved.finance.deriveCountsFromGraph).toBe(false);
    expect(input.checked).toBe(false);
  });

  it('persists edited sticky text after the controlled textarea resets', async () => {
    const initial = createEmptySheet('sheet');
    initial.stickies.push({ id: 'note', text: 'Старый текст', x: 0, y: 0 });
    const harness = renderWithQueuedEdits(initial, (sheet, onEdit) => inspector(sheet, 'note', onEdit));
    const input = screen.getByLabelText<HTMLTextAreaElement>('Текст заметки');
    fireEvent.change(input, { target: { value: 'Новая заметка' } });
    const saved = await harness.persist();
    expect(saved.stickies[0]?.text).toBe('Новая заметка');
    expect(input.value).toBe('Новая заметка');
  });

  it('persists time confirmation from the empty inspector', async () => {
    const harness = renderWithQueuedEdits(createEmptySheet('sheet'), (sheet, onEdit) => inspector(sheet, null, onEdit));
    const input = screen.getByLabelText<HTMLInputElement>('Подтверждаю: время в секундах');
    fireEvent.click(input);
    const saved = await harness.persist();
    expect(saved.shiftConfig.timeUnitConfirmed).toBe(true);
    expect(input.checked).toBe(true);
  });
});
