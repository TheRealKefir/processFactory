// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { App } from '../App';
import { createEmptyProject, createEmptySheet } from '../data/defaultConfigs';
import { createClientStores } from '../store/clientStores';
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
  const stores = await createClientStores({ databaseName: `reload-safety-${crypto.randomUUID()}` });
  opened.push(stores);
  await stores.useAuthStore.getState().enterGuest();
  const project = createEmptyProject('reload-project', 'guest');
  project.sheets.push(createEmptySheet('second-sheet', 'Второй лист'));
  await stores.useProjectStore.getState().openProject(project);
  history.replaceState(null, '', '/#project=reload-project&sheet=sheet_1&view=editor');
  const report = vi.fn<(safe: boolean) => void>();
  render(<App stores={stores} onReloadSafetyChange={report} />);
  await screen.findByRole('region', { name: 'Холст процесса' });
  return { stores, report };
}

it('keeps reload blocked for an invalid settings draft on an inactive sheet and project screen', async () => {
  const { report } = await setup();
  await waitFor(() => expect(report).toHaveBeenLastCalledWith(true));
  fireEvent.click(screen.getByText('Параметры'));
  fireEvent.click(screen.getByRole('button', { name: 'Параметры смены и такта' }));
  fireEvent.change(screen.getByLabelText('Такт, с'), { target: { value: '-' } });
  fireEvent.blur(screen.getByLabelText('Такт, с'));
  await waitFor(() => expect(report).toHaveBeenLastCalledWith(false));
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть диалог' }));
  fireEvent.click(screen.getByRole('tab', { name: 'Второй лист' }));
  await waitFor(() => expect(report).toHaveBeenLastCalledWith(false));
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Главное меню' })).getByRole('button', { name: 'Мои проекты' }));
  await screen.findByRole('heading', { name: 'Проекты' });
  expect(report).toHaveBeenLastCalledWith(false);
});

it('blocks reload until a structural local write settles, even when no numeric draft exists', async () => {
  const { stores, report } = await setup();
  let finish!: () => void;
  const pending = new Promise<void>(resolve => { finish = resolve; });
  vi.spyOn(stores.useProjectStore.getState(), 'editSheet').mockReturnValueOnce(pending);
  fireEvent.click(within(screen.getByRole('complementary', { name: 'Каталог элементов' })).getByRole('button', { name: 'Операция' }));
  const active = stores.useProjectStore.getState();
  expect(active.projects[active.activeProjectId!]?.sheets[0]?.nodes.some(node => node.kind === 'operation')).toBe(false);
  expect(report).not.toHaveBeenLastCalledWith(false);
  fireEvent.pointerDown(screen.getByLabelText('Схема'), { pointerId: 1, clientX: 420, clientY: 260 });
  await waitFor(() => expect(report).toHaveBeenLastCalledWith(false));
  await act(async () => { finish(); await pending; });
  await waitFor(() => expect(report).toHaveBeenLastCalledWith(true));
});
