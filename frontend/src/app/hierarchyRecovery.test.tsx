// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
  cleanup(); opened.splice(0).forEach(stores => stores.close()); vi.restoreAllMocks(); vi.unstubAllGlobals();
  history.replaceState(null, '', '/'); localStorage.clear();
});

it.each(['active', 'other'] as const)('opens invalid hierarchy on the %s sheet in recovery with readonly editor/metrics and an exact raw export', async invalidSheet => {
  const stores = await createClientStores({ databaseName: `hierarchy-recovery-${crypto.randomUUID()}` });
  opened.push(stores); await stores.useAuthStore.getState().enterGuest();
  const project = createEmptyProject('p', 'guest');
  if (invalidSheet === 'other') project.sheets.push(createEmptySheet('other'));
  project.sheets[invalidSheet === 'other' ? 1 : 0]!.hierarchy = { containers: [] };
  await stores.useProjectStore.getState().openProject(project);
  const before = await stores.repository.loadOwner('guest');
  let exported: Blob | undefined;
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL(blob: Blob) { exported = blob; return 'blob:recovery'; }
    static override revokeObjectURL() {}
  });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  history.replaceState(null, '', '/#project=p&sheet=sheet_1&view=editor');
  render(<App stores={stores} />);
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toMatch(/Иерархия.*некорректна/);
  fireEvent.click(within(alert).getByRole('button', { name: 'Экспорт исходного JSON' }));
  const json = await new Promise<string>(resolve => {
    const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsText(exported!);
  });
  const raw = structuredClone(before.projects[0]!); delete raw.syncMetadata;
  expect(JSON.parse(json)).toEqual(raw);
  await screen.findByRole('region',{name:'Холст процесса'},{timeout:10000});fireEvent.click(screen.getByRole('button',{name:/^Объекты/}));fireEvent.click(screen.getByRole('button',{name:'Рабочее место 1'}));
  expect(screen.getByLabelText<HTMLInputElement>('Название').disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'+ Новый лист'}).disabled).toBe(true);fireEvent.click(screen.getByText('Файл',{exact:true}));
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Сохранить снимок локально' }).disabled).toBe(true);
  fireEvent.click(within(screen.getByRole('navigation',{name:'Главное меню'})).getByRole('button',{name:'Метрики'}));
  const check=await screen.findByRole<HTMLButtonElement>('button',{name:'Запустить прогон приёмки'});expect(screen.getByLabelText<HTMLInputElement>(/Подтверждаю: время в секундах/).disabled).toBe(true);
  expect(check.disabled).toBe(true);
  expect(await stores.repository.loadOwner('guest')).toEqual(before);
  expect(stores.useProjectStore.getState().historyBySheetId).toEqual({});
});
