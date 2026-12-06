// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createEmptyProject } from '../data/defaultConfigs';
import { computeInputHash } from '../engine/hash';
import { createClientStores } from '../store/clientStores';
import type { ClientStores } from './types';
import { userOwnerKey } from '../storage/indexedDb';

const opened: ClientStores[] = [];
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

it('rechecks checker permission before committing a queued optimizer preview', async () => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const stores = await createClientStores({ databaseName: `optimizer-role-${crypto.randomUUID()}` });
  opened.push(stores);
  const ownerKey = userOwnerKey('team', 'user');
  const user = { id: 'user', team_id: 'team', team_code: 'team', team_title: 'Команда', login: 'analyst', role: 'analyst' as const };
  stores.useAuthStore.setState({ ownerKey, user, status: 'offline' });
  await stores.useProjectStore.getState().initialize(ownerKey);
  const project = createEmptyProject('p', 'team');
  project.sheets[0]!.nodes[0]!.stockQty = 3; project.sheets[0]!.edges.forEach(edge => { edge.batchSize = 2; });
  await stores.useProjectStore.getState().openProject(project);
  const before = await stores.repository.loadOwner(ownerKey);
  history.replaceState(null, '', '/#project=p&sheet=sheet_1&view=metrics');
  render(<App stores={stores} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Предложить оптимизацию' }));
  fireEvent.click(screen.getByLabelText('Подтверждаю технологическую выполнимость и проверку условий предложения'));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Применить к текущему листу' }));
    stores.useAuthStore.setState({ user: { ...user, role: 'checker' } });
    await stores.useProjectStore.getState().waitForIdle();
  });
  expect(screen.getByRole('alert').textContent).toMatch(/Редактирование недоступно/);
  expect(await stores.repository.loadOwner(ownerKey)).toEqual(before);
  expect(stores.useProjectStore.getState().historyBySheetId).toEqual({});
});
afterEach(() => {
  cleanup(); opened.splice(0).forEach(stores => stores.close()); vi.restoreAllMocks();
  history.replaceState(null, '', '/'); localStorage.clear();
});

it.each(['optimizer', 'linked 8D'] as const)('refuses a queued %s preview after a same-hash hierarchy edit without partial writes', async consumer => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const stores = await createClientStores({ databaseName: `optimizer-revision-${crypto.randomUUID()}` });
  opened.push(stores); await stores.useAuthStore.getState().enterGuest();
  const project = createEmptyProject('p', 'guest'), sheet = project.sheets[0]!;
  sheet.nodes[0]!.stockQty = 3; sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.edges.forEach(edge => { edge.batchSize = 2; });
  sheet.hierarchy = { containers: [{ id: 'P', title: 'До preview', parentContainerId: null, memberEntityIds: [sheet.nodes[1]!.id] }] };
  await stores.useProjectStore.getState().openProject(project);
  history.replaceState(null, '', `/#project=p&sheet=sheet_1&view=metrics&tab=${consumer === 'optimizer' ? 'summary' : 'losses'}`);
  render(<App stores={stores} />);
  await screen.findByRole('heading', { name: 'Метрики и Инфоцентр' });
  if (consumer === 'optimizer') {
    fireEvent.click(screen.getByRole('button', { name: 'Предложить оптимизацию' }));
    fireEvent.click(screen.getByLabelText('Подтверждаю технологическую выполнимость и проверку условий предложения'));
  } else {
    fireEvent.change(screen.getByLabelText('Объект схемы'), { target: { value: sheet.nodes[1]!.id } });
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Ожидание партии' } });
    fireEvent.click(screen.getByRole('button', { name: 'К анализу причины' }));
    fireEvent.change(screen.getByLabelText('Почему 1?'), { target: { value: 'Крупная партия' } });
    fireEvent.click(screen.getByLabelText('Это корень'));
    fireEvent.click(screen.getByRole('button', { name: 'К действию 8D' }));
    fireEvent.change(screen.getByLabelText('D5–D6. Одно действие на смену'), { target: { value: 'Передавать по одному' } });
    fireEvent.change(screen.getByLabelText('Связанная оптимизация'), { target: { value: 'pei_batch_1' } });
    fireEvent.click(screen.getByLabelText('Подтверждаю технологическую выполнимость связанной оптимизации'));
  }
  const expectedHierarchy = { containers: [{ id: 'P', title: 'Процесс', parentContainerId: null, memberEntityIds: [sheet.nodes[1]!.id] }] };
  let hierarchyEdit!: Promise<unknown>;
  await act(async () => {
    const actions = stores.useProjectStore.getState();
    hierarchyEdit = actions.applyHierarchyCommand(actions.captureSheetEdit('p', 'sheet_1'), { kind: 'rename', containerId: 'P', title: 'Процесс' });
    fireEvent.click(screen.getByRole('button', { name: consumer === 'optimizer' ? 'Применить к текущему листу' : 'Применить к этой схеме' }));
    await hierarchyEdit; await actions.waitForIdle();
  });
  const durable = await stores.repository.loadOwner('guest'), saved = durable.projects[0]!;
  expect(saved.sheets[0]!.hierarchy).toEqual(expectedHierarchy);
  expect(saved.sheets[0]!.edges).toEqual(sheet.edges);
  expect(computeInputHash(saved.sheets[0]!)).toBe(computeInputHash(sheet));
  expect(saved.syncMetadata?.localRevision).toBe(1);
  expect(saved.losses).toEqual([]);
  expect(stores.useProjectStore.getState().historyBySheetId[JSON.stringify(['p', 'sheet_1'])]?.undo).toEqual([sheet]);
  expect(durable.outbox).toEqual([]);
  expect(screen.getAllByRole('alert').map(element=>element.textContent).join(' ')).toMatch(/Проект изменился/);
});
