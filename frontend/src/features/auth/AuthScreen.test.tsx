// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import type { ClientStores } from '../../app/types';
import { createClientStores } from '../../store/clientStores';
import { AuthScreen } from './AuthScreen';

const opened: ClientStores[] = [];
afterEach(() => { cleanup(); opened.splice(0).forEach(stores => stores.close()); });

async function setup(transport: typeof fetch = async () => new Response(null, { status: 503 })) {
  const stores = await createClientStores({ databaseName: `auth-ui-${crypto.randomUUID()}`, api: new ApiClient({ fetch: transport }) });
  opened.push(stores);
  render(<AuthScreen stores={stores} />);
  return stores;
}

describe('entry form interactions', () => {
  it('sends one authentication request for two synchronous submit events and keeps input after failure', async () => {
    const responses: ((response: Response) => void)[] = [];
    const transport = vi.fn<typeof fetch>(() => new Promise(resolve => { responses.push(resolve); }));
    await setup(transport);
    fireEvent.change(screen.getByLabelText('Логин команды'), { target: { value: 'shift_analyst' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'wrong-password' } });
    const form = screen.getByLabelText('Пароль').closest('form')!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    const count = transport.mock.calls.length;
    for (const tab of screen.getAllByRole<HTMLButtonElement>('tab')) expect(tab.disabled).toBe(true);
    await act(async () => { responses.forEach(resolve => resolve(new Response(JSON.stringify({ detail: 'Неверный логин или пароль.', code: 'AUTH_INVALID_CREDENTIALS', field_errors: [] }), { status: 401 }))); });
    expect(count).toBe(1);
    expect((await screen.findByRole('alert')).textContent).toContain('Неверный логин');
    expect(screen.getByLabelText<HTMLInputElement>('Логин команды').value).toBe('shift_analyst');
  });

  it('returns from team and invitation forms without discarding the entered fields', async () => {
    await setup();
    fireEvent.change(screen.getByLabelText('Логин команды'), { target: { value: 'line_analyst' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Создать команду' }));
    fireEvent.change(screen.getByLabelText('Код команды'), { target: { value: 'line-a' } });
    fireEvent.change(screen.getByLabelText('Название команды'), { target: { value: 'Линия A' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Войти' }));
    fireEvent.click(screen.getByRole('tab', { name: 'По приглашению' }));
    fireEvent.change(screen.getByLabelText('Код приглашения'), { target: { value: 'invite-code' } });
    fireEvent.click(screen.getByRole('tab', { name: 'Войти' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Создать команду' }));
    expect(screen.getByLabelText<HTMLInputElement>('Логин команды').value).toBe('line_analyst');
    expect(screen.getByLabelText<HTMLInputElement>('Код команды').value).toBe('line-a');
    expect(screen.getByLabelText<HTMLInputElement>('Название команды').value).toBe('Линия A');
    fireEvent.click(screen.getByRole('tab', { name: 'По приглашению' }));
    expect(screen.getByLabelText<HTMLInputElement>('Код приглашения').value).toBe('invite-code');
  });

  it('enters local work through its named action without a server request', async () => {
    const transport = vi.fn<typeof fetch>();
    const stores = await setup(transport);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Демо-режим без сервера (Гость)' })); });
    expect(stores.useAuthStore.getState().status).toBe('guest');
    expect(transport).not.toHaveBeenCalled();
  });

  it('switches the three original tabs with arrows, Home and End while keeping one tab stop and no authentication request', async () => {
    const transport = vi.fn<typeof fetch>();
    await setup(transport);
    const group = screen.getByRole('tablist', { name: 'Способ входа' });
    const tabs = within(group).getAllByRole<HTMLButtonElement>('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual(['Войти', 'Создать команду', 'По приглашению']);
    tabs[0]!.focus();
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs.map(tab => tab.tabIndex)).toEqual([-1, 0, -1]);
    expect(screen.getByRole('tabpanel', { name: 'Создать команду' })).toBeTruthy();
    expect(screen.getByLabelText('Код команды')).toBeTruthy();
    fireEvent.keyDown(tabs[1]!, { key: 'End' });
    expect(document.activeElement).toBe(tabs[2]);
    expect(screen.getByLabelText('Код приглашения')).toBeTruthy();
    fireEvent.keyDown(tabs[2]!, { key: 'Home' });
    expect(document.activeElement).toBe(tabs[0]);
    expect(screen.queryByLabelText('Код приглашения')).toBeNull();
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(tabs[2]);
    expect(tabs.map(tab => tab.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
    expect(transport).not.toHaveBeenCalled();
  });
});
