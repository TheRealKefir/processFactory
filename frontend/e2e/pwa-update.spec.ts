import { createServer } from 'node:http';
import type { AddressInfo, Server } from 'node:net';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { exportProject, guest, importProject, metrics, projectFixture } from './helpers';
import { createEmptySheet } from '../src/data/defaultConfigs';
import type { LossCase8D } from '../src/types/domain';

const distRoot = resolve(fileURLToPath(new URL('../dist/', import.meta.url)));
const mimeTypes: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function startStaticAppServer() {
  let workerRevision = 1;
  let revisionTwoRequests = 0;
  const server = createServer((request, response) => {
    void (async () => {
      const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
      const relativePath = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
      const filePath = resolve(distRoot, relativePath);
      if (filePath !== distRoot && !filePath.startsWith(`${distRoot}${sep}`)) {
        response.writeHead(403).end();
        return;
      }

      try {
        const content = await readFile(filePath);
        if (pathname === '/sw.js') {
          if (workerRevision === 2) revisionTwoRequests += 1;
          const worker = workerRevision === 1 ? content : Buffer.concat([content, Buffer.from(`\nself.addEventListener('message', event => { if (event.data && event.data.type === '__pf_test_revision__') event.ports[0].postMessage(2); });\n`)]);
          response.writeHead(200, {
            'Cache-Control': 'no-cache, no-store, must-revalidate',
            'Content-Type': mimeTypes['.js']!,
            'Service-Worker-Allowed': '/',
          }).end(worker);
          return;
        }
        response.writeHead(200, {
          'Cache-Control': 'no-cache',
          'Content-Type': mimeTypes[extname(filePath)] ?? 'application/octet-stream',
        }).end(content);
      } catch {
        response.writeHead(404).end('Not found');
      }
    })();
  });

  return new Promise<{
    origin: string;
    revisionTwoRequests(): number;
    setWorkerRevision(revision: 1 | 2): void;
    close(): Promise<void>;
  }>((resolveServer, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const address = server.address() as AddressInfo;
      resolveServer({
        origin: `http://127.0.0.1:${address.port}`,
        revisionTwoRequests: () => revisionTwoRequests,
        setWorkerRevision: revision => { workerRevision = revision; },
        close: () => closeServer(server),
      });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolveClose, reject) => {
    server.close(error => error ? reject(error) : resolveClose());
  });
}

async function startGuest(browser: Browser) {
  const appServer = await startStaticAppServer();
  const context = await browser.newContext({ baseURL: appServer.origin, serviceWorkers: 'allow' });
  const page = await context.newPage();
  return { appServer, context, page };
}

function projectWithLoss(secondSheet = false): ReturnType<typeof projectFixture> {
  const project = projectFixture({ name: 'Рабочее место до обновления' });
  const sheet = project.sheets[0]!;
  const station = sheet.nodes.find(node => node.title === 'Рабочее место 1')!;
  const loss: LossCase8D = {
    id: 'pwa-update-loss',
    sheetId: sheet.id,
    nodeOrEdgeId: station.id,
    nodeTitle: station.title,
    mudaType: 'Ожидание',
    observation: 'Карточка должна сохраниться после обновления worker',
    whys: ['Операция ожидает предыдущий этап', 'Партия задерживается', 'Нет подтверждения готовности', 'Сигнал не передан', 'Нет стандарта передачи'],
    rootWhyIndex: 4,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: 'Проверить текущую партию',
    d5Action: 'Согласовать передачу партии',
    targetMetric: 'vpp',
    d8Standardization: 'Закрепить сигнал готовности',
    status: 'draft',
  };
  project.losses.push(loss);
  if (secondSheet) project.sheets.push(createEmptySheet('pwa-second-sheet', 'Другой лист'));
  return project;
}

async function installFirstWorker(page: Page) {
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  await page.evaluate(() => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) throw new Error('The initial service worker did not control the page.');
    (window as Window & { __initialWorker?: ServiceWorker }).__initialWorker = controller;
  });
}

async function installWaitingUpdate(page: Page, appServer: Awaited<ReturnType<typeof startStaticAppServer>>) {
  appServer.setWorkerRevision(2);
  await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
  await expect.poll(() => appServer.revisionTwoRequests()).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
  await expect(page.locator('.pwa-update')).toBeVisible();
}

async function exportedGuestProject(page: Page, project = projectWithLoss()) {
  await guest(page);
  await importProject(page, project);
  const exported = await exportProject(page);
  expect(exported.id).toBeTruthy();
  expect(exported.losses).toHaveLength(1);
  expect(exported.losses[0]?.id).toBe('pwa-update-loss');
  return exported;
}

async function openShiftSettings(page: Page) {
  await page.getByText('Параметры', { exact: true }).click();
  await page.getByRole('button', { name: 'Параметры смены и такта', exact: true }).click();
  return page.getByRole('dialog', { name: 'Параметры смены и такта', exact: true });
}

async function selectSheet(page: Page, name: string) {
  const tab = page.getByRole('tablist', { name: 'Листы проекта', exact: true }).getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

async function openExistingLoss(page: Page, observation: string) {
  await metrics(page);
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  await page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true })
    .getByRole('button', { name: new RegExp(observation) }).click();
  return page.getByRole('textbox', { name: 'Наблюдение', exact: true });
}

async function expectInitialWorkerWaiting(page: Page) {
  await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
  expect(await page.evaluate(() => navigator.serviceWorker.controller === (window as Window & { __initialWorker?: ServiceWorker }).__initialWorker)).toBe(true);
}

async function activeWorkerRevision(page: Page): Promise<number> {
  return page.evaluate(() => new Promise<number>((resolveRevision, rejectRevision) => {
    const controller = navigator.serviceWorker.controller;
    if (!controller) { rejectRevision(new Error('The updated worker does not control the page.')); return; }
    const channel = new MessageChannel();
    const timeout = window.setTimeout(() => rejectRevision(new Error('The active worker did not answer the revision probe.')), 3000);
    channel.port1.onmessage = event => {
      window.clearTimeout(timeout);
      channel.port1.close();
      resolveRevision(event.data as number);
    };
    controller.postMessage({ type: '__pf_test_revision__' }, [channel.port2]);
  }));
}

test('T24 Later keeps the waiting worker pending and the saved guest project available', async ({ browser }) => {
  const { appServer, context, page } = await startGuest(browser);
  try {
    const savedBefore = await exportedGuestProject(page);
    await installFirstWorker(page);
    await installWaitingUpdate(page, appServer);

    await page.getByText('Параметры', { exact: true }).click();
    await page.getByRole('button', { name: 'Параметры смены и такта', exact: true }).click();
    const takt = page.getByLabel('Такт, с', { exact: true });
    await takt.fill('-');
    await expect(takt).toHaveValue('-');
    const update = page.getByRole('button', { name: 'Обновить', exact: true });
    await expect(update).toBeDisabled();
    await page.getByRole('button', { name: 'Закрыть диалог', exact: true }).click();

    await page.getByRole('button', { name: 'Позже', exact: true }).click();

    await expect(page.locator('.pwa-update')).toBeHidden();
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
    expect(await page.evaluate(() => navigator.serviceWorker.controller === (window as Window & { __initialWorker?: ServiceWorker }).__initialWorker)).toBe(true);
    await page.getByText('Параметры', { exact: true }).click();
    await page.getByRole('button', { name: 'Параметры смены и такта', exact: true }).click();
    await expect(page.getByLabel('Такт, с', { exact: true })).toHaveValue('-');
    await page.getByRole('button', { name: 'Закрыть диалог', exact: true }).click();
    expect(await exportProject(page)).toEqual(savedBefore);
  } finally {
    await context.close();
    await appServer.close();
  }
});

test('T24 Update activates the new worker, reloads, and restores the same guest project and 8D card', async ({ browser }) => {
  const { appServer, context, page } = await startGuest(browser);
  try {
    const savedBefore = await exportedGuestProject(page);
    await installFirstWorker(page);
    await installWaitingUpdate(page, appServer);

    const reloaded = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
    await page.getByRole('button', { name: 'Обновить', exact: true }).click();
    await reloaded;

    await expect(page.getByRole('tab', { name: savedBefore.sheets[0]!.name, exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return !registration.waiting && Boolean(navigator.serviceWorker.controller);
    })).toBe(true);
    expect(await activeWorkerRevision(page)).toBe(2);
    expect(await exportProject(page)).toEqual(savedBefore);
  } finally {
    await context.close();
    await appServer.close();
  }
});

test('T24 a cached numeric draft on another sheet keeps Update blocked and survives Later', async ({ browser }) => {
  const { appServer, context, page } = await startGuest(browser);
  try {
    const savedBefore = await exportedGuestProject(page, projectWithLoss(true));
    await installFirstWorker(page);
    await installWaitingUpdate(page, appServer);

    const settings = await openShiftSettings(page);
    await settings.getByLabel('Такт, с', { exact: true }).fill('-');
    await settings.getByRole('button', { name: 'Закрыть диалог', exact: true }).click();
    const update = page.getByRole('button', { name: 'Обновить', exact: true });
    await expect(update).toBeDisabled();

    await selectSheet(page, savedBefore.sheets[1]!.name);
    await expect(update).toBeDisabled();
    await expectInitialWorkerWaiting(page);
    await page.getByRole('button', { name: 'Позже', exact: true }).click();
    await expect(page.locator('.pwa-update')).toBeHidden();
    await expectInitialWorkerWaiting(page);

    await selectSheet(page, savedBefore.sheets[0]!.name);
    const reopened = await openShiftSettings(page);
    await expect(reopened.getByLabel('Такт, с', { exact: true })).toHaveValue('-');
    await expect(reopened.getByLabel('Такт, с', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await reopened.getByRole('button', { name: 'Закрыть диалог', exact: true }).click();
    const exported = await exportProject(page);
    expect(exported.sheets[0]!.shiftConfig.taktSec).toBe(savedBefore.sheets[0]!.shiftConfig.taktSec);
    expect(exported.losses).toEqual(savedBefore.losses);
  } finally {
    await context.close();
    await appServer.close();
  }
});

test('T24 an unsaved existing 8D observation keeps Update blocked after leaving metrics and survives Later', async ({ browser }) => {
  const { appServer, context, page } = await startGuest(browser);
  try {
    const savedBefore = await exportedGuestProject(page, projectWithLoss(true));
    await installFirstWorker(page);
    await installWaitingUpdate(page, appServer);

    const observation = await openExistingLoss(page, savedBefore.losses[0]!.observation);
    const unsavedText = 'Точный несохранённый текст 8D после перехода на другой лист';
    await observation.fill(unsavedText);
    await expect(page.locator('.mx-loss-master .mx-caption')).toContainText('Есть несохранённый ввод');
    const update = page.getByRole('button', { name: 'Обновить', exact: true });
    await expect(update).toBeDisabled();

    await page.getByRole('button', { name: '← К схеме', exact: true }).click();
    await expect(page.locator('.editor-layout')).toBeVisible();
    await expect(update).toBeDisabled();
    await selectSheet(page, savedBefore.sheets[1]!.name);
    await expect(update).toBeDisabled();
    await expectInitialWorkerWaiting(page);
    await page.getByRole('button', { name: 'Позже', exact: true }).click();
    await expect(page.locator('.pwa-update')).toBeHidden();
    await expectInitialWorkerWaiting(page);

    await selectSheet(page, savedBefore.sheets[0]!.name);
    const reopened = await openExistingLoss(page, savedBefore.losses[0]!.observation);
    await expect(reopened).toHaveValue(unsavedText);
    await expect(page.locator('.mx-loss-master .mx-caption')).toContainText('Есть несохранённый ввод');
    expect((await exportProject(page)).losses).toEqual(savedBefore.losses);
  } finally {
    await context.close();
    await appServer.close();
  }
});

test('T24 saving the existing 8D draft clears the Update guard and the new worker restores the saved text', async ({ browser }) => {
  const { appServer, context, page } = await startGuest(browser);
  try {
    const savedBefore = await exportedGuestProject(page);
    await installFirstWorker(page);
    await installWaitingUpdate(page, appServer);

    const observation = await openExistingLoss(page, savedBefore.losses[0]!.observation);
    const savedText = 'Сохранённый текст 8D перед обновлением приложения';
    await observation.fill(savedText);
    const update = page.getByRole('button', { name: 'Обновить', exact: true });
    await expect(update).toBeDisabled();
    await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await expect(page.locator('.mx-loss-master .mx-caption')).toContainText('Карточка сохранена либо ещё не начата');
    await expect(update).toBeEnabled();
    await expectInitialWorkerWaiting(page);
    const savedDraft = await exportProject(page);
    expect(savedDraft.losses[0]!.observation).toBe(savedText);

    const reloaded = page.waitForEvent('framenavigated', frame => frame === page.mainFrame());
    await update.click();
    await reloaded;

    await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
    expect(await activeWorkerRevision(page)).toBe(2);
    expect(await exportProject(page)).toEqual(savedDraft);
  } finally {
    await context.close();
    await appServer.close();
  }
});
