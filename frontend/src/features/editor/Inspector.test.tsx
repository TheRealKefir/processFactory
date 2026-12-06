// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessSheet } from '../../types/domain';
import { Inspector } from './Inspector';

afterEach(cleanup);

function setup() {
  const sheet = createEmptySheet('source');
  const target = createEmptySheet('target', 'Следующая смена');
  const onSheetChange = vi.fn();
  const props: ComponentProps<typeof Inspector> & { onSheetChange(id: string): void } = {
    sheet, availableSheets: [sheet, target], selected: sheet.nodes[1]!.id, readOnly: false,
    onEdit: vi.fn(async () => {}), onSelect: vi.fn(), onLoss: vi.fn(), onDraft: vi.fn(), onSheetChange,
  };
  return { props, target, onSheetChange };
}

describe('Inspector interactions', () => {
  it.each([false, true])('retains the current step assignment until a checked move exists (readOnly=%s)', readOnly => {
    const { props } = setup();
    const group = (id: string) => ({ id, code: id, title: `Стол ${id}`, kind: 'workstation' as const,
      x: 0, y: 0, w: 200, h: 120, staff: 1, elapsedCycleSec: 83, cycleTimeSource: 'measured_elapsed' as const,
      tableCostRub: 0, equipmentCostRub: 0, areaSqm: 0, locked: false });
    props.sheet.groups = [group('A'), group('B')];
    Object.assign(props.sheet.nodes[1]!, { kind: 'step', stationGroupId: 'A', stepNo: 1 });
    props.readOnly = readOnly;
    props.onEdit = vi.fn(async update => { update(props.sheet); });
    const before = structuredClone(props.sheet);
    render(<Inspector {...props} />);
    const station = screen.getByLabelText<HTMLSelectElement>('Стол');
    fireEvent.change(station, { target: { value: 'B' } });
    expect(props.onEdit).not.toHaveBeenCalled();
    expect(props.sheet).toEqual(before);
    expect(station.disabled).toBe(true);
    expect(station.getAttribute('aria-describedby')).toBeTruthy();
    expect(screen.getByText(/Перенос действия требует проверки зависимостей/)).toBeTruthy();
  });

  it('creates a map problem on an edge without leaving the editor', () => {
    const { props } = setup(); props.selected = props.sheet.edges[0]!.id;
    render(<Inspector {...props} />);
    fireEvent.click(screen.getByText(/Проблемы ·/));fireEvent.click(screen.getByRole('button', { name: 'Зафиксировать проблему' }));
    expect(props.onLoss).toHaveBeenCalledExactlyOnceWith(props.selected);
  });
  it('asks for one selected object before creating a problem', () => {
    const { props } = setup(); render(<Inspector {...props} selectionCount={2} />);
    expect(screen.getByText('Выберите один объект, чтобы зафиксировать проблему.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Зафиксировать проблему' })).toBeNull();
  });
  it('opens a referenced sheet in read-only mode without editing the source', () => {
    const { props, target, onSheetChange } = setup();
    Object.assign(props.sheet.nodes[1]!, { kind: 'ref', refSheetId: target.id });
    props.readOnly = true;
    render(<Inspector {...props} />);

    const destination = screen.getByLabelText('Лист назначения');
    expect((destination as HTMLSelectElement).disabled).toBe(true);
    const open = screen.getByRole('button', { name: `Открыть лист: ${target.name}` });
    expect((open as HTMLButtonElement).disabled).toBe(false);
    expect(open.getAttribute('type')).toBe('button');
    fireEvent.click(open);

    expect(onSheetChange).toHaveBeenCalledExactlyOnceWith(target.id);
    expect(props.onEdit).not.toHaveBeenCalled();
  });

  it('disables navigation when a referenced sheet does not exist', () => {
    const { props, onSheetChange } = setup();
    Object.assign(props.sheet.nodes[1]!, { kind: 'ref', refSheetId: 'deleted-sheet' });
    render(<Inspector {...props} />);

    const open = screen.getByRole('button', { name: /Открыть лист/ });
    expect((open as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(open);

    expect(onSheetChange).not.toHaveBeenCalled();
    expect(props.onEdit).not.toHaveBeenCalled();
  });

  it('keeps a rejected numeric save in its field and reports the field invalid until retry succeeds', async () => {
    const { props } = setup();
    let rejectSave!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => { rejectSave = reject; });
    props.onEdit = vi.fn().mockReturnValueOnce(pending).mockImplementationOnce(async (update: (sheet: ProcessSheet) => void) => {
      update(props.sheet);
    });
    const view = render(<Inspector {...props} />);
    const input = screen.getByLabelText('Время') as HTMLInputElement;

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '75' } });
    fireEvent.blur(input);
    expect(props.onDraft).toHaveBeenLastCalledWith(false, input.id);
    await act(async () => { rejectSave(new Error('Не удалось сохранить на устройстве.')); });

    expect(input.value).toBe('75');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(within(input.closest('label')!).getByText('Не удалось сохранить на устройстве.')).toBeTruthy();
    expect(props.onDraft).toHaveBeenLastCalledWith(false, input.id);

    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => {});
    view.rerender(<Inspector {...props} />);

    expect(props.sheet.nodes[1]!.timeValue).toBe(75);
    expect(input.value).toBe('75');
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(props.onDraft).toHaveBeenLastCalledWith(true, input.id);
    expect(props.onEdit).toHaveBeenCalledTimes(2);
  });

  it('shows errors from text edits without an unhandled rejection', async () => {
    const { props } = setup();
    props.onEdit = vi.fn(async () => { throw new Error('Название не сохранено.'); });
    render(<Inspector {...props} />);

    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Новое рабочее место' } });

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Название не сохранено.');
    expect(props.onEdit).toHaveBeenCalledOnce();
  });
});
