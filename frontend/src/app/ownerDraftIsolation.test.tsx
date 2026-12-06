// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { UserProfileDto } from '../api/dto';
import { createEmptyProject } from '../data/defaultConfigs';
import { userOwnerKey } from '../storage/indexedDb';
import { createClientStores } from '../store/clientStores';
import type { LossCase8D, ProjectDocument } from '../types/domain';
import type { ClientStores } from './types';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
const opened: ClientStores[] = [];
const releaseHeldActions: (() => void)[] = [];
afterEach(async () => {
  await act(async () => { releaseHeldActions.splice(0).forEach(release => release()); });
  cleanup();
  opened.splice(0).forEach(stores => stores.close());
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
  localStorage.clear();
});

function card(id: string, observation: string): LossCase8D {
  return {
    id, sheetId: 'sheet_1', nodeOrEdgeId: 'sheet_1_op_1', nodeTitle: 'Рабочее место 1',
    mudaType: 'Ожидание', observation, whys: [], rootWhyIndex: -1,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', d8Standardization: '', targetMetric: 'vpp', status: 'draft',
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

/** Delay completion after the real durable store mutation; do not fake its effects. */
function holdAction(stores: ClientStores, action: 'save' | 'delete', projectId: string) {
  const persisted = deferred(), released = deferred(), completed = deferred();
  releaseHeldActions.push(released.resolve);
  const state = stores.useProjectStore.getState();
  if (action === 'save') {
    const save = state.saveLoss;
    act(() => { stores.useProjectStore.setState({ saveLoss: async (id, loss) => {
      await save(id, loss);
      if (id !== projectId) return;
      persisted.resolve();
      await released.promise;
      completed.resolve();
    } }); });
  } else {
    const remove = state.deleteLoss;
    act(() => { stores.useProjectStore.setState({ deleteLoss: async (id, lossId) => {
      await remove(id, lossId);
      if (id !== projectId) return;
      persisted.resolve();
      await released.promise;
      completed.resolve();
    } }); });
  }
  return {
    persisted: persisted.promise,
    release: async () => {
      await act(async () => { released.resolve(); await completed.promise; });
    },
  };
}

async function setup() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const stores = await createClientStores({ databaseName: `owner-drafts-${crypto.randomUUID()}` });
  opened.push(stores);
  await stores.useAuthStore.getState().enterGuest();
  const project = createEmptyProject('old-project', 'guest', 'Проект прежнего владельца');
  project.losses = [card('first-loss', 'Первая сохранённая карточка'), card('second-loss', 'Вторая сохранённая карточка')];
  await stores.useProjectStore.getState().openProject(project);
  stores.useProjectStore.getState().setOnline(false);
  history.replaceState(null, '', '/#project=old-project&sheet=sheet_1&view=metrics&tab=losses');
  const safety = vi.fn<(safe: boolean) => void>();
  render(<App stores={stores} onReloadSafetyChange={safety} />);
  await screen.findByRole('heading', { name: 'Журнал потерь' });
  return { stores, safety, project };
}

function selectCard(observation: string) {
  const journal = screen.getByRole('complementary', { name: 'Журнал наблюдений' });
  fireEvent.click(within(journal).getByRole('button', { name: new RegExp(observation) }));
}

function editObservation(text: string) {
  fireEvent.change(screen.getByRole('textbox', { name: 'Наблюдение' }), { target: { value: text } });
}

async function switchOwner(stores: ClientStores, withCard = false): Promise<ProjectDocument> {
  const profile: UserProfileDto = { id: 'new-user', team_id: 'new-team', team_code: 'new-team', team_title: 'Другая команда', login: 'other-user', role: 'leader' };
  const ownerKey = userOwnerKey(profile.team_id, profile.id);
  const project = createEmptyProject('new-project', profile.team_id, 'Чистый проект нового владельца');
  if (withCard) project.losses = [card('new-loss', 'Карточка нового владельца')];
  await act(async () => {
    stores.useAuthStore.setState({ status: 'offline', ownerKey, user: profile, accessToken: null });
    await stores.useProjectStore.getState().initialize(ownerKey);
    await stores.useProjectStore.getState().openProject(project);
    stores.useProjectStore.getState().setOnline(false);
  });
  fireEvent.click(await screen.findByRole('button', { name: project.name }));
  await screen.findByRole('region', { name: 'Холст процесса' });
  const menu = screen.getByRole('navigation', { name: 'Главное меню' });
  fireEvent.click(within(menu).getByRole('button', { name: 'Метрики' }));
  await screen.findByRole('heading', { name: 'Метрики и Инфоцентр' });
  fireEvent.click(screen.getByRole('tab', { name: 'Потери · 5 почему · Исикава · 8D' }));
  return project;
}

function toggleMetrics() {
  fireEvent.click(screen.getByRole('tab', { name: 'Сводка, БКИЗП и сравнение смен' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Потери · 5 почему · Исикава · 8D' }));
}

describe('owner isolation for pending loss drafts and reload safety', () => {
  it.each(['save', 'delete'] as const)('does not repopulate the new owner cache when an old %s completes with another card dirty', async action => {
    const { stores, safety } = await setup();
    selectCard('Вторая сохранённая карточка');
    editObservation('Несохранённый ввод только прежнего владельца');
    selectCard('Первая сохранённая карточка');
    if (action === 'save') editObservation('Сохраняемая первая карточка');
    const held = holdAction(stores, action, 'old-project');
    fireEvent.click(screen.getByRole('button', { name: action === 'save' ? 'Сохранить черновик' : 'Удалить карточку' }));
    await act(async () => { await held.persisted; });
    const oldSnapshot = await stores.repository.loadOwner('guest');
    expect(oldSnapshot.projects[0]!.losses.find(loss => loss.id === 'first-loss')?.observation)
      .toBe(action === 'save' ? 'Сохраняемая первая карточка' : undefined);
    await waitFor(() => expect(safety.mock.lastCall?.[0]).toBe(false));

    const project = await switchOwner(stores);
    await held.release();
    toggleMetrics();
    await waitFor(() => expect(safety.mock.lastCall?.[0]).toBe(true));
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Наблюдение' }).value).toBe('');
    expect(screen.queryByText('Несохранённый ввод только прежнего владельца')).toBeNull();
    const newSnapshot = await stores.repository.loadOwner(userOwnerKey('new-team', 'new-user'));
    expect(newSnapshot.projects).toHaveLength(1);
    expect(newSnapshot.projects[0]!.losses).toEqual([]);
    expect(newSnapshot.projects[0]!.sheets).toEqual(project.sheets);
  });

  it('ignores an old pending action for the new owner without letting its late finally cancel a new pending action', async () => {
    const { stores, safety } = await setup();
    selectCard('Первая сохранённая карточка');
    editObservation('Сохранение прежнего владельца');
    const oldAction = holdAction(stores, 'save', 'old-project');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    await act(async () => { await oldAction.persisted; });
    await switchOwner(stores, true);
    await waitFor(() => expect(safety.mock.lastCall?.[0]).toBe(true));

    selectCard('Карточка нового владельца');
    editObservation('Сохранение нового владельца');
    const newAction = holdAction(stores, 'save', 'new-project');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    await act(async () => { await newAction.persisted; });
    await waitFor(() => expect(safety.mock.lastCall?.[0]).toBe(false));
    await oldAction.release();
    toggleMetrics();
    expect(safety.mock.lastCall?.[0]).toBe(false);
    await newAction.release();
    toggleMetrics();
    await waitFor(() => expect(safety.mock.lastCall?.[0]).toBe(true));
    const newSnapshot = await stores.repository.loadOwner(userOwnerKey('new-team', 'new-user'));
    expect(newSnapshot.projects[0]!.losses[0]!.observation).toBe('Сохранение нового владельца');
  });
});
