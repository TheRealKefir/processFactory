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
