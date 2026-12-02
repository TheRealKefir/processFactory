// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { App } from '../App';
import { createEmptyProject } from '../data/defaultConfigs';
import { createClientStores } from '../store/clientStores';
import type { ClientStores } from './types';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
const opened: ClientStores[] = [];
afterEach(() => { cleanup(); opened.splice(0).forEach(stores => stores.close()); history.replaceState(null, '', '/'); localStorage.clear(); });

it('shows a recovery explanation for a raw unsupported local record and leaves it intact', async () => {
  const name = `version-recovery-${crypto.randomUUID()}`;
  const stores = await createClientStores({ databaseName: name }); opened.push(stores);
  const raw = await openDB(name);
  try {
    const project = createEmptyProject('future', 'guest'); project.schemaVersion = 99;
    const record = { ownerKey: 'guest', id: project.id, document: project };
    await raw.put('projects', record);
    await stores.useAuthStore.getState().enterGuest();
    await waitFor(() => expect(stores.useProjectStore.getState().error).toHaveProperty('code', 'UNSUPPORTED_SCHEMA_VERSION'));
    render(<App stores={stores} />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Неподдерживаемая версия схемы');
    expect(alert.textContent).toContain('Локальные данные сохранены без изменений');
    expect(await raw.get('projects', ['guest', project.id])).toEqual(record);
    expect(await raw.getAll('outbox')).toEqual([]);
  } finally { raw.close(); }
});

it('rejects a future JSON import without replacing the current project, history, route or original file', async () => {
  const stores = await createClientStores({ databaseName: `version-import-${crypto.randomUUID()}` }); opened.push(stores);
  await stores.useAuthStore.getState().enterGuest();
  await waitFor(() => expect(stores.useProjectStore.getState().loading).toBe(false));
  const current = createEmptyProject('supported', 'guest');
  await stores.useProjectStore.getState().openProject(current);
  await stores.useProjectStore.getState().editSheet(current.id, current.activeSheetId, sheet => { sheet.name = 'Сохранённая правка'; });
  history.replaceState(null, '', `/#project=${current.id}&sheet=${current.activeSheetId}&view=editor`);
  const before = await stores.repository.loadOwner('guest'), historyBefore = stores.useProjectStore.getState().historyBySheetId;
  const routeBefore = location.hash;
  render(<App stores={stores} />);
  const future = createEmptyProject('incoming', 'guest'); future.sheets[0]!.schemaVersion = 99;
  const original = JSON.stringify(future);
  const file = new File([original], 'future.json', { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: async () => original });
  fireEvent.change(screen.getByLabelText('Импорт JSON'), { target: { files: [file] } });
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Неподдерживаемая версия схемы'));
  expect(await stores.repository.loadOwner('guest')).toEqual(before);
  expect(stores.useProjectStore.getState().activeProjectId).toBe(current.id);
  expect(stores.useProjectStore.getState().historyBySheetId).toEqual(historyBefore);
  expect(location.hash).toBe(routeBefore);
  expect(await file.text()).toBe(original);
});
