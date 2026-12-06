// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createEmptyProject, createEmptySheet } from '../data/defaultConfigs';
import { analyzeSheet } from '../engine';
import { createClientStores } from '../store/clientStores';
import type { ClientStores } from './types';

const opened: ClientStores[] = [];
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { cleanup(); opened.splice(0).forEach(stores => stores.close()); vi.restoreAllMocks(); history.replaceState(null, '', '/'); localStorage.clear(); });
it('keeps a compact exact final in local snapshots while leaving live history and the project unchanged', async () => {
  const stores = await createClientStores({ databaseName: `snapshot-history-${crypto.randomUUID()}` });
  opened.push(stores);
  await stores.useAuthStore.getState().enterGuest();
  const project = createEmptyProject('snapshot-project', 'guest');
  const sheet = project.sheets[0]!;
  sheet.nodes[0]!.stockQty = 3;
  sheet.shiftConfig.timeUnitConfirmed = true;
  await stores.useProjectStore.getState().openProject(project);
  const live = analyzeSheet(sheet).simulation!.edgeBufferHistory!;
  expect(live.status).toBe('available');
  history.replaceState(null, '', '/#project=snapshot-project&sheet=sheet_1&view=editor');
  render(<App stores={stores} />);
  await screen.findByRole('region', { name: 'Холст процесса' });
  fireEvent.click(screen.getByText('Файл'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить снимок локально' }));
  await waitFor(async () => expect(await stores.repository.listDraftRuns('guest')).toHaveLength(1));
  await act(async () => {});
  const [snapshot] = await stores.repository.listDraftRuns('guest');
  expect(snapshot!.analysis!.simulation!.edgeBufferHistory).toEqual({ timelineVersion: 1, source: 'simulation', status: 'not_recorded', final: live.final });
  expect(stores.useProjectStore.getState().projects[project.id]!.sheets[0]).toEqual(sheet);
  expect(JSON.stringify(stores.useProjectStore.getState().projects)).not.toContain('edgeBufferHistory');
  expect(JSON.stringify(stores.useProjectStore.getState().outbox)).not.toContain('edgeBufferHistory');
  expect(analyzeSheet(sheet).simulation!.edgeBufferHistory!.status).toBe('available');
});

it('refuses an old local snapshot callback after owner ABA while the idle queue is pending', async () => {
  const stores = await createClientStores({ databaseName: `snapshot-aba-${crypto.randomUUID()}` });
  opened.push(stores); await stores.useAuthStore.getState().enterGuest();
  const project = createEmptyProject('p', 'guest');
  await stores.useProjectStore.getState().openProject(project);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  stores.useProjectStore.setState({ waitForIdle: () => waiting });
  history.replaceState(null, '', '/#project=p&sheet=sheet_1&view=editor');
  render(<App stores={stores} />);
  await screen.findByRole('region', { name: 'Холст процесса' });
  fireEvent.click(screen.getByText('Файл'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить снимок локально' }));
  await act(async () => {
    await stores.useProjectStore.getState().initialize('user:other:b');
    await stores.useProjectStore.getState().initialize('guest');
  });
  await act(async () => { release(); });
  await waitFor(() => expect(screen.queryByRole('alert')?.textContent).toMatch(/сеанс|сесси|владел/i));
  expect(await stores.repository.listDraftRuns('guest')).toEqual([]);
  expect(await stores.repository.listDraftRuns('user:other:b')).toEqual([]);
});

it.each(['project', 'sheet', 'draft'] as const)('refuses a local snapshot when %s changes while waiting for queued edits', async change => {
  const stores = await createClientStores({ databaseName: `snapshot-context-${crypto.randomUUID()}` });
  opened.push(stores); await stores.useAuthStore.getState().enterGuest();
  const project = createEmptyProject('p', 'guest');
  project.sheets.push(createEmptySheet('sheet_2', 'Второй лист'));
  await stores.useProjectStore.getState().openProject(createEmptyProject('other', 'guest'));
  await stores.useProjectStore.getState().openProject(project);
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  stores.useProjectStore.setState({ waitForIdle: () => waiting });
  history.replaceState(null, '', '/#project=p&sheet=sheet_1&view=editor');
  render(<App stores={stores} />);
  await screen.findByRole('region', { name: 'Холст процесса' });
  fireEvent.click(screen.getByText('Файл'));
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить снимок локально' }));
  if (change === 'draft') {
    fireEvent.click(screen.getByText('Параметры'));
    fireEvent.click(screen.getByRole('button', { name: 'Параметры смены и такта' }));
    fireEvent.change(screen.getByLabelText('Такт, с'), { target: { value: '-' } });
  } else await act(async () => {
    history.replaceState(null, '', change === 'project' ? '/#project=other&sheet=sheet_1&view=editor' : '/#project=p&sheet=sheet_2&view=editor');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await act(async () => { release(); });
  await waitFor(() => expect(screen.queryByText(/Сессия или лист изменились|Завершите ввод перед сохранением снимка/)).toBeTruthy());
  expect(await stores.repository.listDraftRuns('guest')).toEqual([]);
});
