// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api/client';
import type { CreatedInviteDto, InviteDto, PaginatedDto } from '../api/dto';
import { TeamDialog } from './TeamDialog';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const empty: PaginatedDto<InviteDto> = { items: [], total: 0, limit: 100, offset: 0 };
const invite: CreatedInviteDto = { id: 'invite-1', team_id: 't', role: 'analyst', max_uses: 1, used_count: 0,
  created_at: '2026-12-05T10:00:00Z', expires_at: '2026-12-06T10:00:00Z', revoked_at: null, invite_code: 'one-time-code' };

describe('team invitation states', () => {
  it('distinguishes loading from a successfully loaded empty invitation list', async () => {
    const request = deferred<PaginatedDto<InviteDto>>();
    const api = new ApiClient(); vi.spyOn(api, 'listInvites').mockReturnValue(request.promise);
    render(<TeamDialog api={api} teamId="t" onClose={vi.fn()} />);
    expect(screen.getByRole('status').textContent).toMatch(/Загружаем приглашения/);
    expect(screen.queryByText('Приглашений пока нет')).toBeNull();
    await act(async () => { request.resolve(empty); });
    expect(screen.getByText('Приглашений пока нет')).toBeTruthy();
  });

  it('creates a single invitation and blocks dismissal until its one-time code arrives', async () => {
    const request = deferred<CreatedInviteDto>();
    const api = new ApiClient();
    vi.spyOn(api, 'listInvites').mockResolvedValue(empty);
    const create = vi.spyOn(api, 'createInvite').mockReturnValue(request.promise);
    const close = vi.fn();
    render(<TeamDialog api={api} teamId="t" onClose={close} />);
    await act(async () => {});
    const button = screen.getByRole('button', { name: 'Создать приглашение' });
    act(() => { button.click(); button.click(); });
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    const calls = create.mock.calls.length;
    const closes = close.mock.calls.length;
    await act(async () => { request.resolve(invite); });
    expect(calls).toBe(1);
    expect(closes).toBe(0);
    expect(screen.getByLabelText<HTMLInputElement>('Одноразовый код').value).toBe('one-time-code');
  });

  it('ignores an old list response after switching the team scope', async () => {
    const old = deferred<PaginatedDto<InviteDto>>();
    const current = deferred<PaginatedDto<InviteDto>>();
    const api = new ApiClient();
    vi.spyOn(api, 'listInvites').mockImplementation(team => team === 'old' ? old.promise : current.promise);
    const view = render(<TeamDialog api={api} teamId="old" onClose={vi.fn()} />);
    view.rerender(<TeamDialog api={api} teamId="current" onClose={vi.fn()} />);
    await act(async () => { current.resolve(empty); });
    await act(async () => { old.resolve({ ...empty, items: [invite] }); });
    expect(screen.queryByRole('button', { name: /Отозвать/ })).toBeNull();
    expect(screen.getByText('Приглашений пока нет')).toBeTruthy();
  });

  it('does not restore a code from a previous visit after switching team A to B to A', async () => {
    const pending = deferred<CreatedInviteDto>();
    const api = new ApiClient();
    vi.spyOn(api, 'listInvites').mockResolvedValue(empty);
    vi.spyOn(api, 'createInvite').mockReturnValue(pending.promise);
    const view = render(<TeamDialog api={api} teamId="a" onClose={vi.fn()} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Создать приглашение' }));
    view.rerender(<TeamDialog api={api} teamId="b" onClose={vi.fn()} />);
    view.rerender(<TeamDialog api={api} teamId="a" onClose={vi.fn()} />);
    await act(async () => { pending.resolve(invite); });
    expect(screen.queryByLabelText('Одноразовый код')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Создать приглашение' }).disabled).toBe(false);
  });
});
