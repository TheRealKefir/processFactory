// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ApiClient } from '../api/client';
import { createEmptyProject, createEmptySheet } from '../data/defaultConfigs';
import { createClientStores } from '../store/clientStores';
import type { ProcessSheet } from '../types/domain';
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

function completeSheet(sheet: ProcessSheet) {
  sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.nodes.find(node => node.kind === 'warehouse')!.stockQty = 3;
}

async function setup(target: 'sheet' | 'project') {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  const transport = vi.fn<typeof fetch>(async () => { throw new Error('This local scenario must not access the server.'); });
  const stores = await createClientStores({ databaseName: `inspector-scope-${crypto.randomUUID()}`, api: new ApiClient({ fetch: transport }) });
  opened.push(stores);
  await stores.useAuthStore.getState().enterGuest();
  const projectA = createEmptyProject('inspector-a', 'guest', 'Проект A');
  const sheetA = projectA.sheets[0]!;
  sheetA.name = 'Лист A'; completeSheet(sheetA);
  const projectB = target === 'project' ? createEmptyProject('inspector-b', 'guest', 'Проект B') : projectA;
  const sheetB = target === 'project' ? projectB.sheets[0]! : createEmptySheet('sheet-b', 'Лист B');
  sheetB.name = 'Лист B'; completeSheet(sheetB);
  if (target === 'sheet') projectA.sheets.push(sheetB);
  else await stores.useProjectStore.getState().openProject(projectB);
  await stores.useProjectStore.getState().openProject(projectA);
  history.replaceState(null, '', `/#project=${projectA.id}&sheet=${sheetA.id}&view=editor`);
  const validity = vi.fn<(valid: boolean) => void>(), safety = vi.fn<(safe: boolean) => void>();
  render(<App stores={stores} onDraftValidityChange={validity} onReloadSafetyChange={safety} />);
  await screen.findByRole('region', { name: 'Холст процесса' }, { timeout: 10000 });
  const switchTo = async (destination: 'A' | 'B') => {
    if (target === 'sheet') fireEvent.click(screen.getByRole('tab',{name:`Лист ${destination}`}));
    else {
      fireEvent.click(within(screen.getByRole('navigation',{name:'Главное меню'})).getByRole('button',{name:'Мои проекты'}));
      fireEvent.click(await screen.findByRole('button', { name: `Проект ${destination}` }));
    }
    await screen.findByRole('region', { name: 'Холст процесса' }, { timeout: 10000 });
    await waitFor(() => expect(stores.useProjectStore.getState().loading).toBe(false));
    await act(async () => {});
  };
  const selectOperation = () => {
    if(screen.getByRole('button',{name:/^Объекты/}).getAttribute('aria-expanded')!=='true')fireEvent.click(screen.getByRole('button',{name:/^Объекты/}));
    const palette = screen.getByRole('complementary', { name: 'Навигатор редактора' });
    fireEvent.click(within(palette).getByRole('button', { name: 'Рабочее место 1' }));
  };
  const snapshotButton = () => {
    const menu = within(screen.getByRole('navigation',{name:'Главное меню'})).getByText('Файл',{exact:true});
    fireEvent.click(menu);
    return screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить снимок локально' });
  };
  return { stores, projectA, sheetA, projectB, sheetB, validity, safety, transport, switchTo, selectOperation, snapshotButton };
}

describe('inspector drafts and active-context calculation freshness', () => {
  it.each(['sheet', 'project'] as const)('blocks a saved-result snapshot after returning from a clean %s without reselecting the dirty inspector object', async target => {
    const fixture = await setup(target);
    const { stores, projectA, sheetA, projectB, sheetB, validity, safety, transport, switchTo, selectOperation, snapshotButton } = fixture;
    selectOperation();
    const time = screen.getByLabelText<HTMLInputElement>('Время');
    fireEvent.change(time, { target: { value: '-' } }); fireEvent.blur(time);
    expect(time.value).toBe('-');
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(safety).toHaveBeenLastCalledWith(false);
    const before = await stores.repository.loadOwner('guest');
    expect(before.projects.find(project => project.id === projectA.id)!.sheets.find(sheet => sheet.id === sheetA.id)!.nodes[1]!.timeValue).toBe(60);

    await switchTo('B');
    expect(screen.queryByLabelText('Время')).toBeNull();
    expect(validity).toHaveBeenLastCalledWith(true);
    expect(safety).toHaveBeenLastCalledWith(false);
    const cleanSnapshot = snapshotButton();
    expect(cleanSnapshot.disabled).toBe(false);
    fireEvent.click(cleanSnapshot);
    await waitFor(async () => expect(await stores.repository.listDraftRuns('guest')).toHaveLength(1));
    expect((await stores.repository.listDraftRuns('guest'))[0]).toMatchObject({ projectId: projectB.id, sheetId: sheetB.id });

    await switchTo('A');
    expect(screen.queryByLabelText('Время')).toBeNull(); // The invalid field remains unmounted.
    expect(safety).toHaveBeenLastCalledWith(false);
    expect.soft(validity).toHaveBeenLastCalledWith(false);
    const staleSnapshot = snapshotButton();
    expect.soft(staleSnapshot.disabled).toBe(true);
    const persistSnapshot = vi.spyOn(stores.repository, 'putDraftRun'); // Observe the real IndexedDB write.
    fireEvent.click(staleSnapshot);
    await act(async () => { await Promise.all(persistSnapshot.mock.results.map(result => result.value)); });
    expect.soft(await stores.repository.listDraftRuns('guest')).toHaveLength(1);
    selectOperation();
    const restoredTime = screen.getByLabelText<HTMLInputElement>('Время');
    expect(restoredTime.value).toBe('-');
    fireEvent.keyDown(restoredTime, { key: 'Escape' });
    expect(restoredTime.value).toBe('60');
    await waitFor(() => {
      expect(validity).toHaveBeenLastCalledWith(true);
      expect(staleSnapshot.disabled).toBe(false);
    });
    expect(safety).toHaveBeenLastCalledWith(true);
    expect(transport).not.toHaveBeenCalled();
  }, 20000);
});
