import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { hierarchyProject } from './hierarchy-fixtures';
import { createEmptyProject } from '../src/data/defaultConfigs';
import type { LossCase8D, ProjectDocument } from '../src/types/domain';
import type { AuthSessionDto } from '../src/api/dto';
import branchingFixture from '../src/engine/__tests__/fixtures/serial_and_branching.fixture.json' with { type: 'json' };

export async function createTeam(page: Page): Promise<AuthSessionDto> {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  await page.goto('/');
  await page.getByRole('tab', { name: 'Создать команду', exact: true }).click();
  await page.getByLabel('Код команды', { exact: true }).fill(`e2e_${suffix}`);
  await page.getByLabel('Название команды', { exact: true }).fill(`Проверка команды ${suffix}`);
  await page.getByLabel('Логин команды', { exact: true }).fill(`leader_${suffix}`);
  await page.getByLabel('Пароль', { exact: true }).fill('E2e-test-password-5729');
  const response = page.waitForResponse(result => result.url().endsWith('/api/teams') && result.request().method() === 'POST');
  await page.getByRole('button', { name: 'Зарегистрировать команду', exact: true }).click();
  const created = await response;
  expect(created.status()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Проекты' })).toBeVisible();
  return await created.json() as AuthSessionDto;
}

export function projectId(page: Page): string {
  const id = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('project');
  expect(id).toBeTruthy();
  return id!;
}

export async function guest(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Демо-режим без сервера (Гость)', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Проекты' })).toBeVisible();
}

export function projectFixture(options: { name?: string; stock?: number | null; batch?: number; branching?: boolean } = {}): ProjectDocument {
  const project = createEmptyProject('e2e-project', 'guest', options.name ?? 'Проверка потока', '2026-11-28T00:00:00Z');
  const sheet = project.sheets[0]!;
  sheet.name = 'Исходный поток';
  sheet.shiftConfig.timeUnitConfirmed = true;
  sheet.nodes[0]!.stockQty = options.stock === null ? undefined : options.stock ?? 4;
  sheet.nodes[1]!.timeValue = 5;
  sheet.edges.forEach(edge => { edge.timeValue = 2; edge.batchSize = options.batch ?? 1; });
  if (options.branching) {
    project.sheets = [structuredClone(branchingFixture.inputSheet) as typeof sheet];
    project.sheets[0]!.nodes.find(node => node.kind === 'warehouse')!.stockQty = options.stock ?? 4;
    project.activeSheetId = project.sheets[0]!.id;
  }
  return project;
}

export async function importProject(page: Page, project = projectFixture()): Promise<void> {
  await page.getByLabel('Импорт JSON', { exact: true }).setInputFiles({
    name: 'process.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(page.getByRole('tab', { name: project.sheets[0]!.name, exact: true })).toBeVisible();
}

export async function metrics(page: Page): Promise<void> {
  await mainMenu(page);
  await page.getByRole('navigation', { name: 'Главное меню' }).getByRole('button', { name: 'Метрики', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Метрики и Инфоцентр' })).toBeVisible();
}

export async function chooseObject(page: Page, title: string): Promise<void> {
  await expect(page.locator('.editor-layout')).toBeVisible();
  const palette = page.getByRole('complementary', { name: 'Каталог элементов' });
  const opener = page.getByRole('button', { name: 'Каталог', exact: true });
  if (await opener.isVisible()) {
    // CSS responds before matchMedia's React update after a viewport change.
    // Wait until the palette has adopted mobile dialog semantics before opening it.
    const drawer = page.locator('dialog[data-editor-drawer="palette"]');
    await expect(drawer).toHaveAttribute('role', 'dialog');
    if (!(await drawer.evaluate(element => (element as HTMLDialogElement).open))) await opener.click();
  }
  await expect(palette).toBeVisible();
  const list = palette.locator('details');
  if ((await list.getAttribute('open')) === null) await palette.getByText('Список объектов', { exact: true }).click();
  await list.getByRole('button', { name: title, exact: true }).click();
}

export async function mainMenu(page: Page): Promise<void> {
  const toggle = page.getByRole('button', { name: 'Команды', exact: true });
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
}

/** Read the user's exported document, so assertions cover the durable domain model as well as UI. */
export async function exportProject(page: Page): Promise<ProjectDocument> {
  await expect(page.locator('.app-menu')).toBeVisible();
  await mainMenu(page);
  const menu = page.getByRole('navigation', { name: 'Главное меню' });
  await menu.getByText('Файл', { exact: true }).click();
  const downloading = page.waitForEvent('download');
  await menu.getByRole('button', { name: 'Экспорт JSON', exact: true }).click();
  const download = await downloading;
  return JSON.parse(await readFile((await download.path())!, 'utf8')) as ProjectDocument;
}

/** PUT loss DTO uses Z; project GET uses +00:00. Retain all timestamp precision. */
export function expectSameLosses(actual: LossCase8D[], expected: LossCase8D[]): void {
  const canonical = (losses: LossCase8D[]) => losses.map(loss => ({ ...loss,
    rootIshikawaBranch: loss.rootIshikawaBranch ?? null,
    ...(loss.updatedAt ? { updatedAt: loss.updatedAt.replace(/\+00:00$/, 'Z') } : {}),
  }));
  expect(canonical(actual)).toEqual(canonical(expected));
}

export async function commit(page: Page, label: string, value: string): Promise<void> {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.press('Enter');
  await field.blur();
}

export async function fillLoss(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Потери · 5 почему · Исикава · 8D', exact: true }).click();
  await page.getByRole('combobox', { name: 'Объект схемы', exact: true }).selectOption({ label: 'Рабочее место 1' });
  await page.getByLabel('Наблюдение', { exact: true }).fill('Комплект ожидает полной партии перед передачей.');
  await page.getByRole('button', { name: 'К анализу причины', exact: true }).click();
  await page.getByLabel('Почему 1?', { exact: true }).fill('Передача задана только полной партией.');
  await page.getByLabel('Это корень', { exact: true }).check();
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await page.locator('.mx-ishikawa label').filter({ hasText: 'Методы' }).getByRole('textbox').fill('Нет стандарта передачи единичного комплекта.');
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited').getByText('Комплект ожидает полной партии перед передачей.', { exact: true })).toBeVisible();
  await page.getByLabel('D3. Сдерживающее действие', { exact: true }).fill('Проверить очередь.');
  await page.getByLabel('D5–D6. Одно действие на смену', { exact: true }).fill('Проверить передачу единичного комплекта.');
  await page.getByLabel('D7–D8. Стандартизация и закрепление', { exact: true }).fill('Сохранить проверенный стандарт передачи.');
}


/** H5 inputs are self-contained synthetic data, never business seeds. */
export const metricsTabNames = { summary: 'Сводка, БКИЗП и сравнение смен', shift: 'Прогон смены и НЗП', losses: 'Потери · 5 почему · Исикава · 8D' } as const;
export async function syntheticFixture(name: string): Promise<ProjectDocument> { return hierarchyProject(name); }
export interface NativeProjectRecord {
  ownerKey: string; id: string; document: ProjectDocument; lossGenerations?: Record<string, number>;
}
export interface NativeOwnerSnapshot {
  projects: NativeProjectRecord[];
  outbox: { ownerKey: string; key: string; operation: { projectId: string; expectedServerVersion: number | null; localRevision: number; [key: string]: unknown } }[];
  draftRuns: { ownerKey: string; id: string; run: { projectId: string; sheetId: string; inputSnapshot: import('../src/types/domain').ProcessSheet; [key: string]: unknown } }[];
}
/** Does not create/upgrade databases, write records or invoke application stores. */
export async function nativeOwnerSnapshot(page: Page, ownerKey = 'guest'): Promise<NativeOwnerSnapshot> {
  return await page.evaluate(async owner => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('process_factory_db');
      req.onupgradeneeded = () => { req.transaction?.abort(); reject(new Error('Readonly oracle refuses database creation')); };
      req.onerror = () => reject(req.error); req.onsuccess = () => resolve(req.result);
    });
    try {
      const tx = db.transaction(['projects', 'outbox', 'draftRuns'], 'readonly');
      const get = <T,>(req: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
      });
      const [projects, outbox, draftRuns] = await Promise.all([
        get(tx.objectStore('projects').getAll()), get(tx.objectStore('outbox').getAll()), get(tx.objectStore('draftRuns').getAll()),
      ]);
      return { projects: projects.filter(x => owner === '*' || x.ownerKey === owner), outbox: outbox.filter(x => owner === '*' || x.ownerKey === owner), draftRuns: draftRuns.filter(x => owner === '*' || x.ownerKey === owner) } as NativeOwnerSnapshot;
    } finally { db.close(); }
  }, ownerKey);
}
export async function nativeDocument(page: Page, ownerKey = '*'): Promise<ProjectDocument> {
  const id = projectId(page);
  const record = (await nativeOwnerSnapshot(page, ownerKey)).projects.find(item => item.id === id);
  expect(record, `durable project ${id}`).toBeDefined(); return record!.document;
}
export async function importSynthetic(page: Page, document: ProjectDocument): Promise<string> {
  const previous = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('project');
  await page.getByLabel('Импорт JSON', { exact: true }).setInputFiles({ name: `${document.id}.json`, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(document)) });
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('project')).not.toBe(previous);
  await expect(page.locator('.editor-layout')).toBeVisible();
  const id = projectId(page);
  await expect.poll(async () => (await nativeDocument(page)).sheets).toEqual(document.schemaVersion === 2 ? document.sheets.map(sheet => ({ ...sheet, schemaVersion: 3 })) : document.sheets);
  return id;
}
export async function menuAction(page: Page, menu: string, action: string): Promise<void> {
  await mainMenu(page);
  const nav = page.getByRole('navigation', { name: 'Главное меню', exact: true });
  // Resolve disclosures by their own summary, never a similarly named descendant action.
  const target = nav.locator('details').filter({ has: page.locator('summary', { hasText: new RegExp(`^${menu}$`) }) });
  await expect(target).toHaveCount(1);
  if (!(await target.evaluate(el => (el as HTMLDetailsElement).open))) await target.locator('summary').click();
  await target.getByRole('button', { name: action, exact: true }).click();
}
export async function closeInspector(page: Page): Promise<void> {
  const panel = page.locator('.inspector-wrap');
  if (await panel.isVisible()) await panel.getByRole('button', { name: /^(К карте|Закрыть свойства)$/ }).click();
}
export async function hierarchyNavigator(page: Page, tab: 'objects' | 'flows' = 'objects'): Promise<Locator> {
  await closeInspector(page);
  const panel = page.getByRole('complementary', { name: 'Навигатор редактора', exact: true });
  if (!(await panel.isVisible())) await page.locator('.hierarchy-objects-toggle').click();
  await expect(panel).toBeVisible();
  await panel.getByRole('tab', { name: tab === 'objects' ? 'Объекты' : 'Потоки', exact: true }).click();
  return panel;
}
export async function hierarchyOpen(page: Page, id: string): Promise<void> {
  const doc = await nativeDocument(page), sid = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('sheet');
  const sheet = doc.sheets.find(item => item.id === sid)!;
  const container = sheet.hierarchy?.containers.some(item => item.id === id);
  const panel = await hierarchyNavigator(page);
  await panel.locator(`[data-hierarchy-trigger=${JSON.stringify(`open:${id}`)}]`).click();
  await expect.poll(() => page.evaluate(() => history.state?.pfHierarchy?.entry?.focus)).toEqual(
    container ? { kind: 'container', containerId: id } : { kind: 'group', groupId: id },
  );
}
export async function hierarchyRoot(page: Page): Promise<void> {
  await closeInspector(page);
  for (let depth = 0; depth < 34; depth++) {
    const up = page.getByRole('button', { name: 'На уровень выше', exact: true });
    if (!(await up.isVisible())) return;
    await up.click();
  }
  throw new Error('Hierarchy did not return to root within depth32');
}
export async function selectHierarchyObject(page: Page, id: string, additive = false): Promise<void> {
  const doc = await nativeDocument(page), sheet = doc.sheets.find(item => item.id === new URLSearchParams(new URL(page.url()).hash.slice(1)).get('sheet'))!;
  const c = sheet.hierarchy?.containers.find(item => item.id === id), g = sheet.groups.find(item => item.id === id), n = sheet.nodes.find(item => item.id === id);
  expect(c ?? g ?? n, `fixture physical/container id ${id}`).toBeDefined();
  const name = c ? `Процесс · ${c.title} · ${id}` : g ? `РМ · ${g.title} · ${id}` : n!.title;
  const panel = await hierarchyNavigator(page);
  await panel.getByLabel('Поиск объектов', { exact: true }).fill('');
  const button = panel.getByRole('button', { name, exact: true });
  await button.click({ modifiers: additive ? ['Shift'] : [] });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
}
export async function structureAction(page: Page, action: string): Promise<Locator> {
  await closeInspector(page);
  await page.getByLabel(/^Структура текущего уровня:/).click();
  await page.getByRole('button', { name: action, exact: true }).click();
  const dialog = page.getByRole('dialog'); await expect(dialog).toHaveCount(1); await expect(dialog).toBeVisible(); return dialog;
}
export async function revision(page: Page): Promise<number> { return (await nativeDocument(page)).syncMetadata!.localRevision; }
export async function waitRevision(page: Page, expected: number): Promise<void> { await expect.poll(() => revision(page)).toBe(expected); }
export async function ownerForSession(session: AuthSessionDto): Promise<string> { return `user:${session.user.team_id}:${session.user.id}`; }

/** Explicit negative-only fault. Never installs data or substitutes successful persistence. */
export async function installNativeIdbFault(page: Page, kind: 'held' | 'quota'): Promise<void> {
  await page.evaluate(async mode => {
    type Hook = { restore: () => void; release?: () => Promise<void>; ids: string[] };
    const w = window as unknown as { __pfH5Fault?: Hook };
    if (w.__pfH5Fault) throw new Error('Fault already installed');
    if (mode === 'quota') {
      const original = IDBDatabase.prototype.transaction, originalUuid = crypto.randomUUID, ids: string[] = [];
      crypto.randomUUID = () => { const id = originalUuid.call(crypto); ids.push(id); return id; };
      const restore = () => { IDBDatabase.prototype.transaction = original; crypto.randomUUID = originalUuid; };
      IDBDatabase.prototype.transaction = function (...args) {
        if (args[1] === 'readwrite') { IDBDatabase.prototype.transaction = original; throw new DOMException('H5 negative fault: storage quota', 'QuotaExceededError'); }
        return original.apply(this, args);
      };
      w.__pfH5Fault = { ids, restore }; return;
    }
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('process_factory_db'); request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction(['projects', 'outbox'], 'readwrite'); let hold = true;
        const done = new Promise<void>((finish, fail) => { tx.oncomplete = () => { db.close(); finish(); }; tx.onabort = () => { db.close(); fail(tx.error); }; });
        const release = async () => { hold = false; await done; };
        w.__pfH5Fault = { ids: [], release, restore: () => { hold = false; } };
        const pump = () => { if (hold) tx.objectStore('projects').get(['guest', '__h5_unused__']).onsuccess = pump; };
        pump(); resolve();
      };
    });
  }, kind);
}
export async function releaseNativeIdbFault(page: Page): Promise<void> {
  if (page.isClosed()) return;
  await page.evaluate(async () => {
    const w = window as unknown as { __pfH5Fault?: { restore: () => void; release?: () => Promise<void> } };
    const hook = w.__pfH5Fault;
    try { hook?.restore(); await hook?.release?.(); } finally { delete w.__pfH5Fault; }
  });
}
export async function evidence(page: Page, info: TestInfo, label: string): Promise<void> {
  const png = info.outputPath(`${label}.png`); await page.screenshot({ path: png, fullPage: true });
  await info.attach(label, { path: png, contentType: 'image/png' });
  const state = await page.evaluate(() => ({ url: location.href, history: history.state, active: document.activeElement?.outerHTML,
    width: innerWidth, pageWidth: document.documentElement.scrollWidth, height: innerHeight,
    headings: [...document.querySelectorAll('h1,h2')].filter(el => el.getClientRects().length).map(el => el.textContent),
    surfaces: [...document.querySelectorAll('[data-editor-surface]')].map(el => el.getAttribute('data-editor-surface')) }));
  await info.attach(`${label}-state`, { body: JSON.stringify(state, null, 2), contentType: 'application/json' });
}
