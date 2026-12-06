// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApiClient } from '../api/client';
import type { ShiftRunCreateDto } from '../api/dto';
import { createEmptyProject, createEmptySheet } from '../data/defaultConfigs';
import { userOwnerKey } from '../storage/indexedDb';
import { createClientStores } from '../store/clientStores';
import type { ProjectDocument } from '../types/domain';
import type { ClientStores } from './types';

const opened: ClientStores[] = [];
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => {
  cleanup(); opened.splice(0).forEach(stores => stores.close()); vi.restoreAllMocks();
  history.replaceState(null, '', '/'); localStorage.clear();
});

async function setup() {
  const uploads: ShiftRunCreateDto[] = [];
  const api = new ApiClient({ fetch: async (url, init) => {
    if (String(url).endsWith('/runs') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as ShiftRunCreateDto; uploads.push(body);
      return new Response(JSON.stringify({ ...body, id: 'run', project_id: 'p', created_by_user_id: 'user', created_at: '2026-12-05T00:00:00Z' }), { status: 201 });
    }
    return new Response(JSON.stringify({ items: [], total: 0, limit: 10, offset: 0 }));
  } });
  const stores = await createClientStores({ databaseName: `server-snapshot-${crypto.randomUUID()}`, api }); opened.push(stores);
  const ownerKey = userOwnerKey('team', 'user');
  stores.useAuthStore.setState({ ownerKey, status: 'authenticated', user: { id: 'user', team_id: 'team', team_code: 'team', team_title: 'Команда', login: 'analyst', role: 'analyst' } });
  await stores.useProjectStore.getState().initialize(ownerKey);
  const project = createEmptyProject('p', 'team'), sheet = project.sheets[0]!;
  sheet.nodes[0]!.stockQty = 3; sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.hierarchy = { containers: [{ id: 'P', title: 'Процесс', parentContainerId: null, memberEntityIds: [sheet.nodes[1]!.id] }] };
  project.sheets.push(createEmptySheet('sheet_2', 'Второй лист'));
  await stores.useProjectStore.getState().openProject(project);
  await stores.useProjectStore.getState().renameProject('p', 'Ожидает ACK');
  vi.spyOn(api, 'getProject').mockImplementation(async () => structuredClone(stores.useProjectStore.getState().projects.p ?? project));
  const sync = stores.useProjectStore.getState().sync;
  let synchronization!: Promise<void>;
  stores.useProjectStore.setState({ sync: () => synchronization = sync() });
  let release!: () => void, started!: () => void;
  const requested = new Promise<void>(resolve => { started = resolve; });
  let sent!: ProjectDocument;
  vi.spyOn(api, 'updateProject').mockImplementation(async document => {
    sent = structuredClone(document); started();
    await new Promise<void>(resolve => { release = resolve; });
    return { ...sent, version: 2 };
  });
  history.replaceState(null, '', '/#project=p&sheet=sheet_1&view=metrics');
  render(<App stores={stores} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Запустить прогон приёмки' }));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить прогон и проверить на сервере' }));
  await act(async () => { await requested; });
  return { stores, ownerKey, project, uploads, release: async () => { release(); await synchronization; } };
}

it('uploads the exact durable whole hierarchy and acknowledged version after sync', async () => {
  const { stores, uploads, release, project } = await setup();
  await act(async () => { await release(); });
  await waitFor(() => expect(uploads).toHaveLength(1));
  expect(uploads[0]!.input_snapshot).toEqual(project.sheets[0]);
  expect(uploads[0]!.project_version).toBe(2);
  expect(uploads[0]!.input_hash).toBe(uploads[0]!.summary.calculationMetadata.inputHash);
  expect(stores.useProjectStore.getState().outbox).toEqual([]);
});

it.each(['owner ABA', 'sheet', 'draft', 'same-hash hierarchy'] as const)('refuses a server snapshot when %s changes during sync', async change => {
  const { stores, ownerKey, uploads, release } = await setup();
  if (change === 'draft') {
    fireEvent.click(screen.getByText('Параметры'));
    fireEvent.click(screen.getByRole('button', { name: 'Параметры смены и такта' }));
    fireEvent.change(screen.getByLabelText('Такт, с'), { target: { value: '-' } });
  } else await act(async () => {
    if (change === 'owner ABA') {
      await stores.useProjectStore.getState().initialize('guest');
      await stores.useProjectStore.getState().initialize(ownerKey);
    } else if (change === 'sheet') {
      history.replaceState(null, '', '/#project=p&sheet=sheet_2&view=metrics'); window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else if (change === 'same-hash hierarchy') {
      const actions = stores.useProjectStore.getState();
      await actions.applyHierarchyCommand(actions.captureSheetEdit('p', 'sheet_1'), { kind: 'rename', containerId: 'P', title: 'Новее прогона' });
    }
  });
  await act(async () => { await release(); });
  await act(async () => { await stores.useProjectStore.getState().waitForIdle(); });
  if (change === 'draft' || change === 'same-hash hierarchy') expect(screen.queryByText(/Завершите ввод перед сохранением снимка|Сначала синхронизируйте проект/)).toBeTruthy();
  expect(uploads).toEqual([]);
});
