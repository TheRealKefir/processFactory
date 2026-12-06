// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import type { PaginatedDto, ProjectListItemDto, UserProfileDto } from '../../api/dto';
import type { ClientStores } from '../../app/types';
import { createEmptyProject } from '../../data/defaultConfigs';
import { userOwnerKey } from '../../storage/indexedDb';
import { createClientStores } from '../../store/clientStores';
import { ProjectsScreen } from './ProjectsScreen';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
const opened: ClientStores[] = [];
afterEach(() => { cleanup(); opened.splice(0).forEach(stores => stores.close()); vi.restoreAllMocks(); });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function projectPage(name: string): PaginatedDto<ProjectListItemDto> {
  return { items: [{ id: name, team_id: 't', name, template_code: 'empty', schema_version: 1,
    active_sheet_id: 'sheet', sheets_count: 1, version: 1,
    created_at: '2026-11-28T00:00:00Z', updated_at: '2026-11-28T00:00:00Z' }], total: 1, limit: 100, offset: 0 };
}

async function setup(status: 'offline' | 'authenticated' | 'guest' = 'offline', role: UserProfileDto['role'] = 'leader', options: {
  onCreate?: (name: string) => Promise<void>;
  listProjects?: ApiClient['listProjects'];
  onLogout?: () => void;
} = {}) {
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ items: [], total: 0, limit: 100, offset: 0 })));
  const api = new ApiClient({ fetch: transport });
  if (options.listProjects) vi.spyOn(api, 'listProjects').mockImplementation(options.listProjects);
  const stores = await createClientStores({ databaseName: `projects-ui-${crypto.randomUUID()}`, api });
  opened.push(stores);
  const user: UserProfileDto = { id: 'u', team_id: 't', team_code: 'test', team_title: 'Команда', login: 'leader', role };
  const ownerKey = status === 'guest' ? 'guest' : userOwnerKey('t', 'u');
  await stores.useProjectStore.getState().initialize(ownerKey);
  await stores.useProjectStore.getState().openProject(createEmptyProject('p', status === 'guest' ? 'guest' : 't', 'Сохранённый поток'));
  stores.useAuthStore.setState({ status, user: status === 'guest' ? null : user, ownerKey });
  stores.useProjectStore.getState().setOnline(true);
  const onOpen = vi.fn(), onCreate = vi.fn<(name: string) => Promise<void>>(options.onCreate ?? (async () => {})), onImport = vi.fn();
  render(<ProjectsScreen stores={stores} onOpen={onOpen} onCreate={onCreate} onImport={onImport} onLogout={options.onLogout ?? (() => {})} />);
  return { stores, transport, onOpen, onCreate, onImport };
}

describe('project access with an offline team identity', () => {
  it('opens a cached project and explains that creating or importing a team project needs a connection', async () => {
    const { stores, transport, onOpen, onCreate, onImport } = await setup();
    expect(screen.getByText('Офлайн · локальная копия')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранённый поток' }));
    expect(onOpen).toHaveBeenCalledWith(stores.useProjectStore.getState().projects.p);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Новый проект' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Импортировать файл' }).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Действия проекта Сохранённый поток'));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Удалить проект Сохранённый поток' }).disabled).toBe(true);
    expect(screen.getByText(/Для создания, импорта и удаления командных проектов подключитесь к сети/)).toBeTruthy();
    expect(onCreate).not.toHaveBeenCalled();
    expect(onImport).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it('does not delete a local team project when connectivity is lost after opening the confirmation', async () => {
    const { stores } = await setup('authenticated');
    const remove = vi.spyOn(stores.api, 'deleteProject');
    fireEvent.click(screen.getByLabelText('Действия проекта Сохранённый поток'));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить проект Сохранённый поток' }));
    const dialog = screen.getByRole('dialog', { name: 'Удалить проект?' });
    act(() => { stores.useAuthStore.setState({ status: 'offline', accessToken: null }); });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить проект' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/подключитесь к сети/));
    expect(stores.useProjectStore.getState().projects.p?.name).toBe('Сохранённый поток');
    expect(remove).not.toHaveBeenCalled();
  });

  it('keeps a cached checker in read-only mode', async () => {
    await setup('offline', 'checker');
    fireEvent.click(screen.getByLabelText('Действия проекта Сохранённый поток'));
    for (const name of ['Новый проект', 'Импортировать файл', 'Удалить проект Сохранённый поток']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(true);
    }
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранённый поток' }).disabled).toBe(false);
  });

  it('still allows a guest to delete a local project without server access', async () => {
    const { stores, transport } = await setup('guest');
    fireEvent.click(screen.getByLabelText('Действия проекта Сохранённый поток'));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить проект Сохранённый поток' }));
    const dialog = screen.getByRole('dialog', { name: 'Удалить проект?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить проект' }));
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p).toBeUndefined());
    expect(transport).not.toHaveBeenCalled();
  });
});

describe('project creation', () => {
  it('starts only one creation when the same form is submitted twice before the next render', async () => {
    const pending = deferred<void>();
    const { onCreate } = await setup('guest', 'leader', { onCreate: () => pending.promise });
    fireEvent.click(screen.getByRole('button', { name: 'Новый проект' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый проект' });
    const form = within(dialog).getByRole('button', { name: 'Создать' }).closest('form')!;

    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(onCreate).toHaveBeenCalledTimes(1);
    expect(onCreate).toHaveBeenCalledWith('Новый процесс');
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Создаём…' }).disabled).toBe(true);
    await act(async () => { pending.resolve(); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the dialog open until creation finishes, including Escape and backdrop clicks', async () => {
    const pending = deferred<void>();
    await setup('guest', 'leader', { onCreate: () => pending.promise });
    fireEvent.click(screen.getByRole('button', { name: 'Новый проект' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый проект' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать' }));

    expect(dialog.getAttribute('aria-busy')).toBe('true');
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Закрыть диалог' }).disabled).toBe(true);
    fireEvent(dialog, new Event('cancel', { bubbles: false, cancelable: true }));
    fireEvent.click(dialog);
    expect(screen.getByRole('dialog', { name: 'Новый проект' })).toBe(dialog);

    await act(async () => { pending.resolve(); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('retains the name and allows one fresh attempt after a failed creation', async () => {
    const first = deferred<void>(), retry = deferred<void>();
    const create = vi.fn<(name: string) => Promise<void>>()
      .mockImplementationOnce(() => first.promise).mockImplementationOnce(() => retry.promise);
    const { onCreate } = await setup('guest', 'leader', { onCreate: create });
    fireEvent.click(screen.getByRole('button', { name: 'Новый проект' }));
    const dialog = screen.getByRole('dialog', { name: 'Новый проект' });
    fireEvent.change(within(dialog).getByLabelText('Название проекта'), { target: { value: 'Новый цех' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать' }));

    await act(async () => { first.reject(new Error('Создание не удалось')); });
    expect(within(dialog).getByRole('alert').textContent).toBe('Создание не удалось');
    expect(within(dialog).getByRole<HTMLInputElement>('textbox').value).toBe('Новый цех');
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Создать' }).disabled).toBe(false);
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Закрыть диалог' }).disabled).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Создать' }));

    expect(onCreate).toHaveBeenCalledTimes(2);
    expect(onCreate).toHaveBeenLastCalledWith('Новый цех');
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Создаём…' }).disabled).toBe(true);
    await act(async () => { retry.resolve(); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('project list request ordering', () => {
  it.each(['success', 'failure'] as const)('ignores an older %s while the new owner list is loading', async outcome => {
    const older = deferred<PaginatedDto<ProjectListItemDto>>(), current = deferred<PaginatedDto<ProjectListItemDto>>();
    const listProjects = vi.fn<ApiClient['listProjects']>()
      .mockImplementationOnce(() => older.promise).mockImplementationOnce(() => current.promise);
    const { stores } = await setup('authenticated', 'leader', { listProjects });
    act(() => { stores.useAuthStore.setState({ ownerKey: userOwnerKey('t', 'another-user') }); });
    expect(listProjects).toHaveBeenCalledTimes(2);

    await act(async () => {
      if (outcome === 'success') older.resolve(projectPage('Старый владелец'));
      else older.reject(new Error('Ошибка старого владельца'));
    });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Загружаем проекты…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Старый владелец' })).toBeNull();
    await act(async () => { current.resolve(projectPage('Текущий владелец')); });
    expect(screen.getByRole('button', { name: 'Текущий владелец' })).toBeTruthy();
    expect(screen.queryByText('Загружаем проекты…')).toBeNull();
  });

  it('keeps the latest successful list when an earlier request succeeds after reconnect', async () => {
    const older = deferred<PaginatedDto<ProjectListItemDto>>(), current = deferred<PaginatedDto<ProjectListItemDto>>();
    const listProjects = vi.fn<ApiClient['listProjects']>()
      .mockImplementationOnce(() => older.promise).mockImplementationOnce(() => current.promise);
    const { stores } = await setup('authenticated', 'leader', { listProjects });
    act(() => { stores.useProjectStore.getState().setOnline(false); });
    act(() => { stores.useProjectStore.getState().setOnline(true); });
    expect(listProjects).toHaveBeenCalledTimes(2);
    await act(async () => { current.resolve(projectPage('После подключения')); });
    await act(async () => { older.resolve(projectPage('До подключения')); });

    expect(screen.getByRole('button', { name: 'После подключения' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'До подключения' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('keeps the latest failure when an older request rejects afterwards', async () => {
    const older = deferred<PaginatedDto<ProjectListItemDto>>(), current = deferred<PaginatedDto<ProjectListItemDto>>();
    const listProjects = vi.fn<ApiClient['listProjects']>()
      .mockImplementationOnce(() => older.promise).mockImplementationOnce(() => current.promise);
    const { stores } = await setup('authenticated', 'leader', { listProjects });
    act(() => { stores.useProjectStore.getState().setOnline(false); });
    act(() => { stores.useProjectStore.getState().setOnline(true); });
    await act(async () => { current.reject(new Error('Текущая ошибка')); });
    await act(async () => { older.reject(new Error('Устаревшая ошибка')); });

    expect(screen.getByRole('alert').textContent).toContain('Текущая ошибка');
    expect(screen.queryByText('Загружаем проекты…')).toBeNull();
  });

  it('clears the server loading state when the connection is lost before a response arrives', async () => {
    const pending = deferred<PaginatedDto<ProjectListItemDto>>();
    const { stores } = await setup('authenticated', 'leader', { listProjects: () => pending.promise });
    expect(screen.getByText('Загружаем проекты…')).toBeTruthy();
    act(() => { stores.useProjectStore.getState().setOnline(false); });

    expect(screen.queryByText('Загружаем проекты…')).toBeNull();
    await act(async () => { pending.reject(new Error('Сеть недоступна')); });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('project registry interactions', () => {
  it('provides one creation action and one import action for a genuinely empty registry', async () => {
    const { stores } = await setup('guest');
    await act(async () => { await stores.useProjectStore.getState().removeProject('p'); });
    expect(screen.getAllByRole('button', { name: /Новый проект|Создать проект/ })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /Импорт/ })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Создайте первую модель процесса' })).toBeTruthy();
  });

  it('filters only the loaded registry and recovers from no search results without refetching', async () => {
    const listProjects = vi.fn<ApiClient['listProjects']>(async () => projectPage('Сборка рамы'));
    await setup('authenticated', 'leader', { listProjects });
    await screen.findByRole('button', { name: 'Сборка рамы' });
    const search = screen.getByRole('searchbox', { name: 'Поиск в загруженных проектах' });
    fireEvent.change(search, { target: { value: 'РАМЫ' } });
    expect(screen.getByRole('button', { name: 'Сборка рамы' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Сохранённый поток' })).toBeNull();
    fireEvent.change(search, { target: { value: 'нет такого проекта' } });
    expect(screen.getByText('Ничего не найдено')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить поиск' }));
    expect(screen.getByRole('button', { name: 'Сохранённый поток' })).toBeTruthy();
    expect(listProjects).toHaveBeenCalledTimes(1);
    expect(listProjects).toHaveBeenCalledWith({ limit: 100 });
  });

  it('shows pending on the opening project row and sends only one remote document read', async () => {
    const request = deferred<ReturnType<typeof createEmptyProject>>();
    const { stores, onOpen } = await setup('authenticated', 'leader', { listProjects: async () => projectPage('Сборка рамы') });
    const get = vi.spyOn(stores.api, 'getProject').mockReturnValue(request.promise);
    const open = await screen.findByRole('button', { name: 'Сборка рамы' });
    act(() => { open.click(); open.click(); });
    const calls = get.mock.calls.length;
    const busy = open.closest('tr')?.getAttribute('aria-busy');
    const remote = createEmptyProject('Сборка рамы', 't', 'Сборка рамы');
    await act(async () => { request.resolve(remote); });
    expect(calls).toBe(1);
    expect(busy).toBe('true');
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith(remote);
  });

  it('ignores a remote open completed after the authentication owner changed', async () => {
    const request = deferred<ReturnType<typeof createEmptyProject>>();
    const { stores, onOpen } = await setup('authenticated', 'leader', { listProjects: async () => projectPage('Сборка рамы') });
    vi.spyOn(stores.api, 'getProject').mockReturnValue(request.promise);
    fireEvent.click(await screen.findByRole('button', { name: 'Сборка рамы' }));
    act(() => { stores.useAuthStore.setState({ ownerKey: userOwnerKey('t', 'new-owner') }); });
    await act(async () => { request.resolve(createEmptyProject('Сборка рамы', 't')); });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('invalidates the earlier open after an owner A to B to A round trip, including a batched switch', async () => {
    const old = deferred<ReturnType<typeof createEmptyProject>>();
    const fresh = deferred<ReturnType<typeof createEmptyProject>>();
    const { stores, onOpen } = await setup('authenticated', 'leader', { listProjects: async () => projectPage('Сборка рамы') });
    const get = vi.spyOn(stores.api, 'getProject').mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    fireEvent.click(await screen.findByRole('button', { name: 'Сборка рамы' }));
    act(() => {
      stores.useAuthStore.setState({ ownerKey: userOwnerKey('t', 'temporary-owner') });
      stores.useAuthStore.setState({ ownerKey: userOwnerKey('t', 'u') });
    });
    const open = await screen.findByRole('button', { name: 'Сборка рамы' });
    expect((open as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(open);
    await act(async () => { old.resolve(createEmptyProject('old-visit', 't')); });
    expect(onOpen).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledTimes(2);
    const document = createEmptyProject('fresh-visit', 't');
    await act(async () => { fresh.resolve(document); });
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(document);
  });

  it('keeps a delete confirmation pending and sends one delete command', async () => {
    const pending = deferred<void>();
    const { stores } = await setup('authenticated');
    const remove = vi.spyOn(stores.api, 'deleteProject').mockReturnValue(pending.promise);
    fireEvent.click(screen.getByLabelText('Действия проекта Сохранённый поток'));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить проект Сохранённый поток' }));
    const dialog = screen.getByRole('dialog', { name: 'Удалить проект?' });
    const confirm = within(dialog).getByRole('button', { name: 'Удалить проект' });
    act(() => { confirm.click(); confirm.click(); });
    fireEvent(dialog, new Event('cancel', { cancelable: true })); fireEvent.click(dialog);
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(remove).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(); });
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p).toBeUndefined());
  });

  it('removes the deleted project from its original owner without deleting another owner’s same-ID project', async () => {
    const pending = deferred<void>();
    let stores!: ClientStores;
    const logout = () => {
      stores.useAuthStore.setState({ status: 'anonymous', user: null, accessToken: null, ownerKey: null });
      stores.useProjectStore.getState().clear();
    };
    ({ stores } = await setup('authenticated', 'leader', { onLogout: logout }));
    const owner = userOwnerKey('t', 'u');
    const otherOwner = userOwnerKey('other-team', 'other-user');
    await stores.repository.commit(otherOwner, createEmptyProject('p', 'other-team', 'Другой проект'), []);
    vi.spyOn(stores.api, 'deleteProject').mockReturnValue(pending.promise);

    fireEvent.click(screen.getByLabelText('Действия проекта Сохранённый поток'));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить проект Сохранённый поток' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить проект?' }))
      .getByRole('button', { name: 'Удалить проект' }));
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    const otherUser: UserProfileDto = { id: 'other-user', team_id: 'other-team', team_code: 'other',
      team_title: 'Другая команда', login: 'leader', role: 'leader' };
    stores.useAuthStore.setState({ status: 'authenticated', user: otherUser, accessToken: 'other-token', ownerKey: otherOwner });
    await act(async () => { await stores.useProjectStore.getState().initialize(otherOwner); });
    await act(async () => { pending.resolve(); });

    expect((await stores.repository.loadOwner(owner)).projects).toHaveLength(0);
    expect((await stores.repository.loadOwner(otherOwner)).projects.map(project => project.name)).toEqual(['Другой проект']);
    expect(stores.useProjectStore.getState().projects.p?.name).toBe('Другой проект');
  });

  it('cleans the active store when the original owner signs back in before the delete response', async () => {
    const pending = deferred<void>();
    let stores!: ClientStores;
    const logout = () => {
      stores.useAuthStore.setState({ status: 'anonymous', user: null, accessToken: null, ownerKey: null });
      stores.useProjectStore.getState().clear();
    };
    ({ stores } = await setup('authenticated', 'leader', { onLogout: logout }));
    const owner = userOwnerKey('t', 'u');
    vi.spyOn(stores.api, 'deleteProject').mockReturnValue(pending.promise);

    fireEvent.click(screen.getByLabelText('Действия проекта Сохранённый поток'));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить проект Сохранённый поток' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Удалить проект?' }))
      .getByRole('button', { name: 'Удалить проект' }));
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    const user: UserProfileDto = { id: 'u', team_id: 't', team_code: 'test', team_title: 'Команда', login: 'leader', role: 'leader' };
    stores.useAuthStore.setState({ status: 'authenticated', user, accessToken: 'new-token', ownerKey: owner });
    await act(async () => { await stores.useProjectStore.getState().initialize(owner); });
    expect(stores.useProjectStore.getState().ownerKey).toBe(owner);
    expect(stores.useProjectStore.getState().projects.p?.name).toBe('Сохранённый поток');

    await act(async () => { pending.resolve(); });

    expect((await stores.repository.loadOwner(owner)).projects).toHaveLength(0);
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p).toBeUndefined());
  });
});
