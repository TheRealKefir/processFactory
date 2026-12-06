// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createEmptyProject } from '../data/defaultConfigs';
import { SettingsDialog } from './SettingsDialog';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(cleanup);

describe('settings numeric persistence', () => {
  it('keeps the entered value and draft gate when the queued sheet save fails', async () => {
    const project = createEmptyProject('settings-project', 'guest');
    let reject!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, fail) => { reject = fail; });
    const onDraft = vi.fn();
    render(<SettingsDialog section="shift" project={project} sheet={project.sheets[0]!} readOnly={false}
      onEdit={() => pending} onDraft={onDraft} onRename={vi.fn()} onBaseline={vi.fn()} onClose={vi.fn()} />);
    const input = screen.getByLabelText('Такт, с') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '75' } }); fireEvent.blur(input);
    expect(onDraft).toHaveBeenLastCalledWith(false, expect.any(String));
    await act(async () => reject(new Error('Сохранение смены недоступно')));
    expect(screen.getByText('Сохранение смены недоступно')).toBeTruthy();
    expect(screen.getByLabelText('Такт, с')).toBe(input);
    expect(input.value).toBe('75'); expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(onDraft).toHaveBeenLastCalledWith(false, expect.any(String));
  });
});

describe('sheet settings sections', () => {
  it('requests a controlled section change and displays the requested finance groups only after the parent changes section', () => {
    const project = createEmptyProject('settings-project', 'guest');
    const onSectionChange = vi.fn();
    const props = { section: 'shift' as 'shift' | 'finance', project, sheet: project.sheets[0]!, readOnly: false,
      onEdit: vi.fn(async () => {}), onDraft: vi.fn(), onRename: vi.fn(), onBaseline: vi.fn(), onClose: vi.fn(), onSectionChange };
    const view = render(<SettingsDialog {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ставки и учёт' }));
    expect(onSectionChange).toHaveBeenCalledWith('finance');
    expect(screen.getByLabelText('Такт, с')).toBeTruthy();
    view.rerender(<SettingsDialog {...props} section="finance" />);
    expect(screen.queryByLabelText('Такт, с')).toBeNull();
    for (const name of ['Метод учёта', 'Труд', 'Площадь и оборудование', 'Материалы и прочее']) {
      expect(screen.getByRole('group', { name })).toBeTruthy();
    }
  });

  it('groups shift, quality, resources and personnel without changing the numeric bounds', () => {
    const project = createEmptyProject('settings-project', 'guest');
    render(<SettingsDialog section="shift" project={project} sheet={project.sheets[0]!} readOnly
      onEdit={vi.fn(async () => {})} onDraft={vi.fn()} onRename={vi.fn()} onBaseline={vi.fn()} onClose={vi.fn()} />);
    for (const name of ['Смена и план', 'Качество', 'Ресурсы и начальные очереди', 'Персонал']) {
      expect(screen.getByRole('group', { name })).toBeTruthy();
    }
    expect(screen.getByLabelText<HTMLInputElement>('Качество, %').disabled).toBe(true);
  });
});
