// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../api/client';
import { App } from '../App';
import { lossToDto, type UserProfileDto } from '../api/dto';
import { createEmptyProject } from '../data/defaultConfigs';
import { userOwnerKey } from '../storage/indexedDb';
import { createClientStores } from '../store/clientStores';
import type { LossCase8D } from '../types/domain';
import { LossConflictDialog } from './LossConflictDialog';
import type { ClientStores } from './types';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
const opened: ClientStores[] = [];
afterEach(() => { cleanup(); opened.splice(0).forEach(stores => stores.close()); vi.restoreAllMocks(); });
const profile: UserProfileDto = { id: 'u', team_id: 't', team_code: 'test', team_title: 'Команда', login: 'leader', role: 'leader' };
function loss(id = 'loss'): LossCase8D {
  return { id, sheetId: 'sheet_1', nodeOrEdgeId: 'sheet_1_ws1', nodeTitle: 'Сборка', mudaType: 'Ожидание', observation: `Моя ${id}`,
    whys: [], rootWhyIndex: -1, ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', d8Standardization: '', targetMetric: 'vpp', status: 'draft', version: 2 };
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const conflict = () => json({ detail: 'Версия изменилась', code: 'VERSION_CONFLICT', field_errors: [], meta: { server_version: 99 } }, 409);
async function setup(options: { mixed?: boolean; absent?: boolean; count?: number; offline?: boolean; checker?: boolean; app?: boolean } = {}) {
  const server = createEmptyProject('p', 't', 'Поток', '2026-11-28T00:00:00Z'); server.version = 7;
  server.losses = options.absent ? [] : Array.from({ length: options.count ?? 1 }, (_, index) => ({ ...loss(`loss${index}`), observation: `Серверная loss${index}`, version: 8, updatedAt: '2026-11-28T01:00:00Z' }));
  let permitSave = false, reads = 0, getStatus = 200, writes = 0;
  let beforeRead: (() => Promise<void>) | undefined;
  const transport = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url), method = init?.method ?? 'GET';
    if (path.endsWith('/projects/p') && method === 'GET') {
      reads += 1; await beforeRead?.();
      return getStatus === 200 ? json({ id: server.id, team_id: server.teamId, name: server.name, template_code: server.templateCode, schema_version: server.schemaVersion,
        active_sheet_id: server.activeSheetId, compare_baseline_sheet_id: null, version: server.version, updated_at: server.updatedAt, sheets: server.sheets, losses: server.losses })
        : json({ detail: 'Проект недоступен', code: 'RESOURCE_NOT_FOUND', field_errors: [] }, getStatus);
    }
    if (path.endsWith('/projects/p') && method === 'PUT') return conflict();
    if (path.includes('/projects/p/losses') && (method === 'PUT' || method === 'POST')) {
      writes += 1; if (!permitSave) return conflict();
      const body = JSON.parse(String(init?.body));
      const id = method === 'POST' ? body.id : path.split('/').at(-1)!;
      const current = server.losses.find(item => item.id === id);
      const saved = { ...loss(id), ...body.analysis, observation: body.observation, version: (current?.version ?? 0) + 1 };
      server.losses = [...server.losses.filter(item => item.id !== id), saved];
      return json({ ...lossToDto(saved), id, sheet_key: 'sheet_1', version: saved.version, updated_at: '2026-11-28T02:00:00Z' });
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });
  const stores = await createClientStores({ databaseName: `loss-ui-${crypto.randomUUID()}`, api: new ApiClient({ fetch: transport }) }); opened.push(stores);
  const ownerKey = userOwnerKey('t', 'u');
  await stores.useProjectStore.getState().initialize(ownerKey);
  const local = structuredClone(server); local.losses = Array.from({ length: options.count ?? 1 }, (_, index) => loss(`loss${index}`));
  local.sheets[0]!.nodes[1]!.id = 'sheet_1_ws1';
  // The real store + IndexedDB + ApiClient exercise conflict selection through the HTTP boundary.
  await stores.useProjectStore.getState().openProject(local);
  for (const item of local.losses) await stores.useProjectStore.getState().saveLoss('p', item);
  if (options.mixed) await stores.useProjectStore.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Мой граф'; });
  await stores.useProjectStore.getState().sync();
  stores.useAuthStore.setState({ status: options.offline ? 'offline' : 'authenticated', user: { ...profile, role: options.checker ? 'checker' : 'leader' }, ownerKey });
  stores.useProjectStore.getState().setOnline(!options.offline);
  const onClose = vi.fn();
  history.replaceState(null, '', '/#project=p&sheet=sheet_1&view=editor');
  const view = render(options.app ? <App stores={stores} /> : <LossConflictDialog stores={stores} projectId="p" onClose={onClose} />);
  if (options.app) fireEvent.click(screen.getByRole('button', { name: 'Конфликт версий' }));
  return { stores, server, view, onClose, reads: () => reads, writes: () => writes,
    allowSave: () => { permitSave = true; }, setGetStatus: (value: number) => { getStatus = value; }, setBeforeRead: (value: () => Promise<void>) => { beforeRead = value; } };
}
const card = (id = 'loss0') => screen.getByRole('region', { name: `Конфликт карточки ${id}` });
async function load(id = 'loss0') {
  fireEvent.click(within(card(id)).getByRole('button', { name: /Загрузить|Обновить/ }));
  await within(card(id)).findByRole('region', { name: 'Серверная версия' });
  await waitFor(() => expect(within(card(id)).getByRole<HTMLButtonElement>('button', { name: 'Обновить серверную карточку' }).disabled).toBe(false));
}
async function choose(label: string, id = 'loss0') {
  fireEvent.click(within(card(id)).getByRole('button', { name: label }));
  fireEvent.click(within(card(id)).getByRole('button', { name: 'Подтвердить выбор' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: `Конфликт карточки ${id}` })).toBeNull());
}
describe('per-card sync conflict UI with durable stores', () => {
  it('exports the local document before any conflict choice without exporting sync metadata', async () => {
    const { stores } = await setup();
    let exported: Blob | undefined;
    const createObjectURL = vi.fn((blob: Blob) => { exported = blob; return 'blob:local-copy'; });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    try {
      const before = await stores.repository.loadOwner(userOwnerKey('t', 'u'));
      fireEvent.click(screen.getByRole('button', { name: 'Экспортировать локальную версию' }));
      expect(exported).toBeInstanceOf(Blob);
      const text = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsText(exported!);
      });
      const document = JSON.parse(text);
      expect(document.losses[0].observation).toBe('Моя loss0');
      expect(document).not.toHaveProperty('syncMetadata');
      expect(click).toHaveBeenCalledOnce();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:local-copy');
      expect(await stores.repository.loadOwner(userOwnerKey('t', 'u'))).toEqual(before);
    } finally { vi.unstubAllGlobals(); }
  });
  it('opens the per-card dialog from the workspace status without offering graph replacement', async () => {
    await setup({ app: true });
    expect(screen.getByRole('dialog', { name: 'Синхронизация и сохранение' })).toBeTruthy();
    expect(card()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Перезаписать сервер' })).toBeNull();
  });
  it('resolves a loss-only conflict explicitly then syncs the queued local card to an empty queue', async () => {
    const { stores, server, allowSave } = await setup();
    expect(screen.queryByRole('region', { name: 'Конфликт графа и параметров' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Создать копию листа' })).toBeNull();
    await load();
    expect(within(card()).getByRole('region', { name: 'Локальная версия' }).textContent).toContain('Моя loss0');
    expect(within(card()).getByRole('region', { name: 'Серверная версия' }).textContent).toContain('Серверная loss0');
    const graph = structuredClone(stores.useProjectStore.getState().projects.p!.sheets);
    await choose('Заменить серверную моей');
    expect(stores.useProjectStore.getState().outbox[0]).toMatchObject({ kind: 'SAVE_LOSS', status: 'pending', expectedServerVersion: 8 });
    expect(stores.useProjectStore.getState().projects.p!.sheets).toEqual(graph);
    const syncNow = screen.getByRole<HTMLButtonElement>('button', { name: 'Синхронизировать сейчас' });
    await waitFor(() => expect(syncNow.disabled).toBe(false));
    allowSave(); fireEvent.click(syncNow);
    await waitFor(() => expect(stores.useProjectStore.getState().outbox).toEqual([]));
    expect(server.losses[0]!.observation).toBe('Моя loss0');
    expect(screen.getByText('Операций в очереди этого проекта: 0.')).toBeTruthy();
  });
  it('retains the graph and second card conflicts after accepting only the first server card', async () => {
    const { stores, onClose } = await setup({ mixed: true, count: 2 });
    expect(screen.getByRole('region', { name: 'Конфликт графа и параметров' })).toBeTruthy();
    await load(); await choose('Принять серверную карточку');
    expect(card('loss1')).toBeTruthy(); expect(onClose).not.toHaveBeenCalled();
    expect(stores.useProjectStore.getState().outbox).toHaveLength(2);
    expect(stores.useProjectStore.getState().projects.p!.sheets[0]!.name).toBe('Мой граф');
    expect(stores.useProjectStore.getState().projects.p!.losses.find(item => item.id === 'loss0')!.observation).toBe('Серверная loss0');
  });
  it.each(['Принять удаление', 'Восстановить мою карточку'])('offers %s only after a successful accessible-project preview', async label => {
    const { stores } = await setup({ absent: true });
    expect(within(card()).queryByRole('button', { name: label })).toBeNull();
    await load(); await choose(label);
    const snapshot = await stores.repository.loadOwner(userOwnerKey('t', 'u'));
    expect(snapshot.projects[0]!.losses).toHaveLength(label === 'Принять удаление' ? 0 : 1);
    expect(snapshot.outbox).toHaveLength(label === 'Принять удаление' ? 0 : 1);
  });
  it('keeps local data and offers no deletion/recreation when GET project returns 404', async () => {
    const { stores, setGetStatus } = await setup(); setGetStatus(404);
    const before = await stores.repository.loadOwner(userOwnerKey('t', 'u'));
    fireEvent.click(within(card()).getByRole('button', { name: 'Загрузить серверную карточку' }));
    expect(await within(card()).findByRole('alert')).toHaveProperty('textContent', 'Проект недоступен');
    expect(within(card()).queryByRole('button', { name: 'Принять удаление' })).toBeNull();
    expect(within(card()).queryByRole('button', { name: 'Восстановить мою карточку' })).toBeNull();
    expect(await stores.repository.loadOwner(userOwnerKey('t', 'u'))).toEqual(before);
  });
  it('rejects a stale server choice, preserves both texts and requires a refreshed preview', async () => {
    const { stores, server } = await setup(); await load();
    server.losses[0]!.version = 9; server.losses[0]!.observation = 'Новая серверная';
    fireEvent.click(within(card()).getByRole('button', { name: 'Заменить серверную моей' }));
    fireEvent.click(within(card()).getByRole('button', { name: 'Подтвердить выбор' }));
    expect(await within(card()).findByRole('alert')).toHaveProperty('textContent', expect.stringContaining('изменилась'));
    expect(stores.useProjectStore.getState().projects.p!.losses[0]!.observation).toBe('Моя loss0');
    expect(within(card()).getByRole<HTMLButtonElement>('button', { name: 'Заменить серверную моей' }).disabled).toBe(true);
    await load(); expect(within(card()).getByRole('region', { name: 'Серверная версия' }).textContent).toContain('Новая серверная');
  });
  it('blocks duplicate confirmation and dialog close while the fresh server read is pending', async () => {
    const { setBeforeRead, reads, onClose, stores } = await setup(); await load();
    let finish!: () => void; setBeforeRead(() => new Promise<void>(resolve => { finish = resolve; }));
    fireEvent.click(within(card()).getByRole('button', { name: 'Принять серверную карточку' }));
    const confirm = within(card()).getByRole('button', { name: 'Подтвердить выбор' });
    fireEvent.click(confirm); fireEvent.click(confirm);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(reads()).toBe(2)); expect(onClose).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(stores.useProjectStore.getState().outbox).toEqual([]));
  });
  it.each([{ offline: true }, { checker: true }])('disables server actions for %j while exposing the local conflict', async options => {
    const { reads } = await setup(options);
    expect(within(card()).getByText('Моя loss0')).toBeTruthy();
    const loadButton = within(card()).getByRole<HTMLButtonElement>('button', { name: 'Загрузить серверную карточку' });
    expect(loadButton.disabled).toBe(true); fireEvent.click(loadButton); expect(reads()).toBe(0);
  });
  it('counts only the active project queue and keeps graph controls separate', async () => {
    const { stores } = await setup();
    await act(async () => {
      await stores.useProjectStore.getState().openProject(createEmptyProject('other', 't'));
      await stores.useProjectStore.getState().editSheet('other', 'sheet_1', sheet => { sheet.name = 'Другая очередь'; });
    });
    expect(stores.useProjectStore.getState().outbox).toHaveLength(2);
    expect(screen.getByText('Операций в очереди этого проекта: 1.')).toBeTruthy();
  });
  it('requires a new preview after a local card edit and exposes its current text', async () => {
    const { stores } = await setup(); await load();
    await act(async () => { await stores.useProjectStore.getState().saveLoss('p', { ...stores.useProjectStore.getState().projects.p!.losses[0]!, observation: 'Новый локальный текст' }); });
    expect(within(card()).getByRole('region', { name: 'Локальная версия' }).textContent).toContain('Новый локальный текст');
    expect(within(card()).getByRole<HTMLButtonElement>('button', { name: 'Принять серверную карточку' }).disabled).toBe(true);
  });
  it('clears the loaded preview when the project context changes', async () => {
    const { stores, view, onClose } = await setup(); await load();
    await act(async () => { await stores.useProjectStore.getState().openProject(createEmptyProject('other', 't')); });
    view.rerender(<LossConflictDialog stores={stores} projectId="other" onClose={onClose} />);
    expect(screen.queryByText('Серверная loss0')).toBeNull();
    view.rerender(<LossConflictDialog stores={stores} projectId="p" onClose={onClose} />);
    expect(within(card()).queryByRole('region', { name: 'Серверная версия' })).toBeNull();
    expect(within(card()).getByRole('button', { name: 'Загрузить серверную карточку' })).toBeTruthy();
  });
  it('ignores a late preview after the owner changes', async () => {
    const { stores, setBeforeRead } = await setup();
    let finish!: () => void; setBeforeRead(() => new Promise<void>(resolve => { finish = resolve; }));
    fireEvent.click(within(card()).getByRole('button', { name: 'Загрузить серверную карточку' }));
    await act(async () => {
      stores.useAuthStore.setState({ ownerKey: userOwnerKey('t', 'new-owner') });
      await stores.useProjectStore.getState().initialize(userOwnerKey('t', 'new-owner'));
      finish();
    });
    expect(screen.queryByText('Серверная loss0')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Принять серверную карточку' })).toBeNull();
  });
  it('hides the previous owner conflict while the project store is switching accounts', async () => {
    const { stores } = await setup(); await load();
    act(() => { stores.useAuthStore.setState({ ownerKey: userOwnerKey('t', 'another-user') }); });
    expect(screen.queryByText('Моя loss0')).toBeNull();
    expect(screen.queryByText('Серверная loss0')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Синхронизировать сейчас' }).disabled).toBe(true);
  });
});
