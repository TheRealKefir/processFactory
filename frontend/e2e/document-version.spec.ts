import { expect, test } from '@playwright/test';
import type { ProjectDocument } from '../src/types/domain';
import { exportProject, guest, importProject, projectFixture } from './helpers';

test('rejects a future import while preserving the current project and route', async ({ page }) => {
  await guest(page);
  await importProject(page, projectFixture({ name: 'Поддержанный исходник' }));
  const before = await exportProject(page), url = page.url();
  const incoming = structuredClone(before);
  incoming.sheets[0]!.schemaVersion = 99;
  const original = Buffer.from(JSON.stringify(incoming));
  await page.getByLabel('Импорт JSON', { exact: true }).setInputFiles({
    name: 'unsupported-future.json', mimeType: 'application/json', buffer: original,
  });
  await expect(page.getByRole('alert')).toContainText('Неподдерживаемая версия схемы');
  await expect(page).toHaveURL(url);
  expect(await exportProject(page)).toEqual(before);
  expect(JSON.parse(original.toString())).toEqual(incoming);
});

test('shows unsupported local recovery after reload without relabelling or clearing stored data', async ({ page }) => {
  await guest(page);
  await importProject(page, projectFixture({ name: 'Локальная будущая запись' }));
  const before = await exportProject(page);
  const snapshot = await page.evaluate(async id => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('process_factory_db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(['projects', 'outbox'], 'readwrite');
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
      });
      const projects = transaction.objectStore('projects');
      const request = projects.get(['guest', id]);
      const record = await new Promise<{ ownerKey: string; id: string; document: ProjectDocument; lossGenerations?: Record<string, number> }>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      record.document.schemaVersion = 99;
      projects.put(record);
      const outboxRequest = transaction.objectStore('outbox').getAll();
      const outbox = await new Promise<unknown[]>((resolve, reject) => {
        outboxRequest.onsuccess = () => resolve(outboxRequest.result);
        outboxRequest.onerror = () => reject(outboxRequest.error);
      });
      await done;
      return { record, outbox };
    } finally { database.close(); }
  }, before.id);
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Неподдерживаемая версия схемы');
  await expect(page.getByRole('alert')).toContainText('Локальные данные сохранены без изменений');
  const recovered = await page.evaluate(async id => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('process_factory_db');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(['projects', 'outbox'], 'readonly');
      const get = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const [record, outbox] = await Promise.all([
        get(transaction.objectStore('projects').get(['guest', id])),
        get(transaction.objectStore('outbox').getAll()),
      ]);
      return { record, outbox };
    } finally { database.close(); }
  }, before.id);
  expect(recovered).toEqual(snapshot);
});
