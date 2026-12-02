// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { App } from '../App';
import { createEmptyProject } from '../data/defaultConfigs';
import { analyzeSheet } from '../engine';
import { createClientStores } from '../store/clientStores';
import type { ClientStores } from './types';

const opened: ClientStores[] = [];
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { cleanup(); opened.splice(0).forEach(stores => stores.close()); history.replaceState(null, '', '/'); localStorage.clear(); });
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
