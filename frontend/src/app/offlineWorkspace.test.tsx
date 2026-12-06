// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApiClient } from '../api/client';
import type { AuthSessionDto, UserProfileDto } from '../api/dto';
import { createEmptyProject } from '../data/defaultConfigs';
import { userOwnerKey } from '../storage/indexedDb';
import { createClientStores } from '../store/clientStores';
import type { ClientStores } from './types';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
const opened: ClientStores[] = [];
afterEach(() => {
  cleanup(); opened.splice(0).forEach(stores => stores.close()); vi.restoreAllMocks();
  history.replaceState(null, '', '/'); localStorage.clear();
});
const profile: UserProfileDto = { id: 'u', team_id: 't', team_code: 'test', team_title: 'Команда', login: 'leader', role: 'leader' };

async function setup(options: { fetch?: typeof fetch; checker?: boolean; pending?: boolean; connected?: boolean } = {}) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(options.connected ?? true);
  const transport = vi.fn(options.fetch ?? (async () => { throw new TypeError('Network unavailable'); }) as typeof fetch);
  const stores = await createClientStores({ databaseName: `offline-ui-${crypto.randomUUID()}`, api: new ApiClient({ fetch: transport }) });
  opened.push(stores);
  const ownerKey = userOwnerKey('t', 'u');
  await stores.useProjectStore.getState().initialize(ownerKey);
  await stores.useProjectStore.getState().openProject(createEmptyProject('p', 't', 'Локальный процесс'));
  stores.useAuthStore.setState({ status: 'offline', user: { ...profile, role: options.checker ? 'checker' : 'leader' }, ownerKey });
  stores.useProjectStore.getState().setOnline(options.connected ?? true);
  if (options.pending) await stores.useProjectStore.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Локальное изменение'; });
  history.replaceState(null, '', '/#project=p&sheet=sheet_1&view=editor');
  render(<App stores={stores} />);
  await screen.findByRole('region',{name:'Холст процесса'});fireEvent.click(screen.getByRole('button',{name:/^Объекты/}));
  return { stores, transport };
}

describe('offline workspace UI', () => {
  it('renders the guest project workspace after entering guest mode', async () => {
    const stores = await createClientStores({ databaseName: `offline-ui-guest-${crypto.randomUUID()}` });
    opened.push(stores);
    history.replaceState(null, '', '/');
    await stores.useAuthStore.getState().enterGuest();
    render(<App stores={stores} />);
    expect(screen.getByRole('heading', { name: 'Проекты' })).toBeTruthy();
  }, 20000);

  it('keeps local editing available while blocking server invitations and official acceptance', async () => {
    const { stores, transport } = await setup();
    expect(screen.getByRole('button', { name: 'Офлайн · локальная копия' })).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Команда' }).disabled).toBe(true);
    fireEvent.click(await screen.findByRole('button', { name: 'Рабочее место 1' }));
    const input = screen.getByLabelText<HTMLInputElement>('Название');
    fireEvent.change(input, { target: { value: 'Локальная операция' } });
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p?.sheets[0]?.nodes[1]?.title).toBe('Локальная операция'));
    expect(stores.useProjectStore.getState().outbox).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Главное меню' })).getByRole('button', { name: 'Метрики' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Запустить прогон приёмки' }));
    const dialog = screen.getByRole('dialog', { name: 'Проверка расчёта и история' });
    expect(within(dialog).getByRole<HTMLButtonElement>('button', { name: 'Сохранить прогон и проверить на сервере' }).disabled).toBe(true);
    expect(within(dialog).getByText(/Серверная проверка невозможна офлайн/)).toBeTruthy();
    expect(transport).not.toHaveBeenCalled();
  }, 20000);

  it('retains the cached checker role and disables editing', async () => {
    await setup({ checker: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Рабочее место 1' }));
    expect(screen.getByLabelText<HTMLInputElement>('Название').disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '+ Новый лист' }).disabled).toBe(true);
  });

  it('keeps an invalid settings draft gated after saving a different field and reopening settings', async () => {
    const { stores } = await setup();
    const openSettings = () => {
      fireEvent.click(screen.getByText('Параметры'));
      fireEvent.click(screen.getByRole('button', { name: 'Параметры смены и такта' }));
    };
    openSettings();
    fireEvent.change(screen.getByLabelText('Длительность смены, мин'), { target: { value: '-' } });
    fireEvent.blur(screen.getByLabelText('Длительность смены, мин'));
    fireEvent.change(screen.getByLabelText('Такт, с'), { target: { value: '121' } });
    fireEvent.blur(screen.getByLabelText('Такт, с'));
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p?.sheets[0]?.shiftConfig.taktSec).toBe(121));
    expect(screen.getByText(/Есть незавершённый ввод/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть диалог' }));
    openSettings();
    expect(screen.getByLabelText<HTMLInputElement>('Длительность смены, мин').value).toBe('-');
    expect(screen.getByText(/Есть незавершённый ввод/)).toBeTruthy();
  }, 20000);

  it('saves and lists a local immutable snapshot without a server request', async () => {
    const { stores, transport } = await setup();
    fireEvent.click(screen.getByText('Файл'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить снимок локально' }));
    await waitFor(async () => expect(await stores.repository.listDraftRuns(userOwnerKey('t', 'u'))).toHaveLength(1));
    const [saved] = await stores.repository.listDraftRuns(userOwnerKey('t', 'u'));
    expect(saved?.inputSnapshot.id).toBe('sheet_1');
    await act(async () => { await stores.useProjectStore.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'После снимка'; }); });
    expect((await stores.repository.listDraftRuns(userOwnerKey('t', 'u')))[0]?.inputSnapshot.name).toBe('Смена 1 (Базовая)');
    fireEvent.click(screen.getByText('Файл'));
    fireEvent.click(screen.getByRole('button', { name: 'Локальные снимки' }));
    const dialog = await screen.findByRole('dialog', { name: 'Локальные снимки расчёта' });
    expect(within(dialog).getByText('Смена 1 (Базовая)')).toBeTruthy();
    expect(within(dialog).getByRole('button', { name: 'Экспорт снимка JSON' })).toBeTruthy();
    expect(transport).not.toHaveBeenCalled();
  }, 20000);

  it('pastes the copied object after another selection and after clearing the selection', async () => {
    const { stores } = await setup();
    fireEvent.click(screen.getByRole('button', { name: 'Рабочее место 1' }));
    fireEvent.keyDown(document.body, { key: 'c', ctrlKey: true });
    fireEvent.click(within(screen.getByRole('complementary',{name:'Навигатор редактора'})).getByRole('button', { name: 'Склад' }));
    fireEvent.keyDown(document.body, { key: 'v', ctrlKey: true });
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p?.sheets[0]?.nodes.filter(node => node.title === 'Рабочее место 1 (копия)')).toHaveLength(1));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'v', ctrlKey: true });
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p?.sheets[0]?.nodes.filter(node => node.title === 'Рабочее место 1 (копия)')).toHaveLength(2));
  }, 20000);

  it('moves and deletes the batch selected with Shift while leaving other nodes intact', async () => {
    const { stores } = await setup();
    fireEvent.click(within(screen.getByRole('complementary',{name:'Навигатор редактора'})).getByRole('button', { name: 'Склад' }));
    fireEvent.click(screen.getByRole('button', { name: 'Рабочее место 1' }), { shiftKey: true });
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p?.sheets[0]?.nodes.map(node => node.x)).toEqual([100, 340, 560]));
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.keyDown(document.body, { key: 'Delete' });
    await waitFor(() => expect(stores.useProjectStore.getState().projects.p?.sheets[0]?.nodes.map(node => node.kind)).toEqual(['output']));
  }, 20000);

  it('refreshes the real session before sending pending edits after the online event', async () => {
    let releaseRefresh!: (response: Response) => void;
    const refreshResponse = new Promise<Response>(resolve => { releaseRefresh = resolve; });
    const requests: string[] = [];
    const { stores } = await setup({ connected: false, pending: true, fetch: async (url, init) => {
      const path = String(url); requests.push(path);
      if (path.endsWith('/auth/refresh')) return refreshResponse;
      if (path.endsWith('/projects/p') && init?.method === 'PUT') {
        const update = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ ...update, id: 'p', team_id: 't', template_code: 'custom', version: 2, losses: [], updated_at: '2026-11-28T01:00:00Z' }));
      }
      if(path.includes('/projects?'))return new Response(JSON.stringify({items:[],total:0,limit:100,offset:0}));
      throw new Error(`Unexpected request: ${path}`);
    } });
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(requests).toEqual(['/api/auth/refresh']));
    expect((await stores.repository.loadOwner(userOwnerKey('t', 'u'))).outbox).toHaveLength(1);
    const session: AuthSessionDto = { access_token: 'memory-only', token_type: 'bearer', expires_in: 900, user: profile };
    await act(async () => { releaseRefresh(new Response(JSON.stringify(session))); });
    await waitFor(() => expect(requests).toContain('/api/projects/p'), { timeout: 4000 });
    await waitFor(() => expect(stores.useProjectStore.getState().outbox).toHaveLength(0));
    expect(requests[0]).toBe('/api/auth/refresh');
    expect(stores.useAuthStore.getState().status).toBe('authenticated');
  });
});
