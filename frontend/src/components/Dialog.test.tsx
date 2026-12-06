// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Dialog } from './Dialog';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(cleanup);

describe('dialog interaction boundaries', () => {
  it.each(['Escape', 'backdrop'])('blocks %s while pending even when the caller has no close guard', method => {
    const onClose = vi.fn();
    render(<Dialog title="Запись" busy onClose={onClose}><p>Сохраняется…</p></Dialog>);
    const dialog = screen.getByRole('dialog', { name: 'Запись' });
    if (method === 'Escape') fireEvent(dialog, new Event('cancel', { cancelable: true }));
    else fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('starts an ordinary form at its first editable field', () => {
    render(<Dialog title="Имя проекта" onClose={vi.fn()}><label>Название<input /></label></Dialog>);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Название' }));
  });

  it('returns focus to the stable workspace heading when its opener was removed', () => {
    const opener = document.createElement('button');
    document.body.append(opener); opener.focus();
    const view = render(<><h1 tabIndex={-1} data-workspace-heading>Проекты</h1><Dialog title="Изменение" onClose={vi.fn()}><input aria-label="Имя" /></Dialog></>);
    opener.remove();
    view.rerender(<h1 tabIndex={-1} data-workspace-heading>Проекты</h1>);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Проекты' }));
  });
});
