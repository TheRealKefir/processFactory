import { expect, test, type Locator, type Page } from '@playwright/test';
import { canonicalBudgetProject, hierarchyProject } from './hierarchy-fixtures';
import { closeInspector, evidence, guest, hierarchyNavigator, hierarchyOpen, importSynthetic, mainMenu, menuAction, metrics, metricsTabNames, nativeDocument, nativeOwnerSnapshot, projectId, selectHierarchyObject, structureAction } from './helpers';

const pageErrors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const errors: string[] = []; pageErrors.set(page, errors); page.on('pageerror', error => errors.push(String(error))); });
test.afterEach(async ({ page }, info) => { await info.attach('uncaught-page-errors', { body: JSON.stringify(pageErrors.get(page) ?? []), contentType: 'application/json' }); expect.soft(pageErrors.get(page) ?? []).toEqual([]); });
const tab = (page: Page, id: keyof typeof metricsTabNames) => page.getByRole('tab', { name: metricsTabNames[id], exact: true });
async function start(page: Page, name = 'fx-flat') { await guest(page); return await importSynthetic(page, hierarchyProject(name)); }
async function backToMap(page: Page) { await page.getByRole('button', { name: '← К схеме', exact: true }).click(); await expect(page.locator('.editor-layout')).toBeVisible(); }
async function noPageOverflow(page: Page) { expect(await page.evaluate(() => document.documentElement.scrollWidth), 'only explicit local regions may scroll horizontally').toBeLessThanOrEqual(await page.evaluate(() => innerWidth)); }
async function inventory(page: Page) { await tab(page, 'shift').click(); await page.getByRole('button', { name: 'Запасы (НЗП)', exact: true }).click(); await expect(page.getByRole('region', { name: 'Бланк НЗП', exact: true })).toBeVisible(); }

// The original seven commands and separate three-tab Metrics screen, never global task navigation.
test('O01 @guest original seven menus / Excel sheets / independent view and detail controls', async ({ page }, info) => {
  await guest(page); await expect(page.getByRole('heading', { name: 'Проекты', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Создать проект', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Создать проект', exact: true }).click(); const form = page.getByRole('dialog', { name: 'Новый проект', exact: true }); await form.getByLabel('Название проекта', { exact: true }).fill('Синтетический original-IA проект');
  await form.getByRole('button', { name: 'Создать', exact: true }).click(); await expect(page.locator('.editor-layout')).toBeVisible(); expect((await nativeDocument(page)).sheets[0]).not.toHaveProperty('hierarchy');
  await mainMenu(page);
  expect(await page.getByRole('navigation', { name: 'Главное меню' }).locator(':scope > details > summary, :scope > button').allTextContents()).toEqual(['Файл', 'Правка', 'Вставка', 'Формат', 'Метрики', 'Параметры', 'О программе']);
  await expect(page.getByRole('tablist', { name: 'Листы проекта', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: '+ Новый лист', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Схема', exact: true })).toHaveAttribute('aria-pressed', 'true'); await page.getByRole('button', { name: 'КПСЦ', exact: true }).click(); await expect(page.getByRole('region', { name: 'Карта потока создания ценности', exact: true })).toBeVisible();
  await menuAction(page, 'Формат', 'Столы ↔ Шаги'); expect((await nativeDocument(page)).sheets[0]!.viewLevel).toBe('steps'); expect((await nativeDocument(page)).sheets[0]).not.toHaveProperty('hierarchy');
  await menuAction(page, 'Файл', 'Открыть шаблон'); const templates = page.getByRole('dialog', { name: 'Встроенные шаблоны процессов' }); await expect(templates).toContainText('появятся'); await templates.getByRole('button', { name: 'Закрыть диалог' }).click(); await evidence(page, info, 'original-editor');
});

test('O02 @guest separate Metrics3tabs/one sheet control/BKIZP5-KPI4/back exact Canvas', async ({ page }, info) => {
  await start(page, 'fx-h'); await hierarchyOpen(page, 'P'); await selectHierarchyObject(page, 'A'); const accepted = await page.evaluate(() => history.state.pfHierarchy.entry);
  await metrics(page); await expect(page.getByRole('heading', { name: 'Метрики и Инфоцентр', exact: true })).toBeVisible();
  const tabs = page.getByRole('tablist', { name: 'Разделы Метрик и Инфоцентра' }); expect(await tabs.getByRole('tab').allTextContents()).toEqual(Object.values(metricsTabNames));
  await expect(page.getByRole('combobox', { name: 'Активный лист', exact: true })).toHaveCount(1); await expect(page.getByRole('tablist', { name: 'Листы проекта' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Стенд БКИЗП' }).locator(':scope > details')).toHaveCount(5); await expect(page.locator('.mx-kpis > button')).toHaveCount(4);
  await expect(page.getByRole('checkbox', { name: /Подтверждаю: время в секундах/ })).toBeChecked(); await expect(page.getByRole('button', { name: 'Предложить оптимизацию', exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Запустить прогон приёмки', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Активный лист', exact: true }).selectOption('h-ref'); await tab(page, 'losses').click(); await expect(page.getByRole('combobox', { name: 'Активный лист', exact: true })).toHaveValue('h-ref');
  await inventory(page); const url = page.url(); await page.getByRole('button', { name: 'Хронометраж', exact: true }).click(); expect(page.url()).toBe(url); expect(new URLSearchParams(new URL(url).hash.slice(1)).get('tab')).toBe('shift');
  await page.getByRole('combobox', { name: 'Активный лист', exact: true }).selectOption('h-main'); await tab(page, 'summary').click(); await evidence(page, info, 'original-metrics'); await backToMap(page);
  await expect.poll(() => page.evaluate(() => history.state.pfHierarchy.entry.focus)).toEqual(accepted.focus);
});

test('O03 @guest filtered Yamazumi spotlight restores exact original tab/slice and source identity', async ({ page }) => {
  await start(page, 'fx-h'); const before = await nativeOwnerSnapshot(page); await metrics(page); await page.getByRole('combobox', { name: 'Срез', exact: true }).selectOption('A');
  const trigger = page.locator('[data-spotlight-origin="A"]'); await trigger.scrollIntoViewIfNeeded(); const originY = await page.evaluate(() => scrollY); await trigger.click();
  await expect(page.locator('.process-canvas [data-entity-id="A"]')).toHaveClass(/selected/); await page.getByRole('button', { name: '← Вернуться в Метрики', exact: true }).click();
  await expect(tab(page, 'summary')).toHaveAttribute('aria-selected', 'true'); await expect(page.getByRole('combobox', { name: 'Срез', exact: true })).toHaveValue('A'); await expect(trigger).toBeFocused(); await expect.poll(() => page.evaluate(() => scrollY)).toBe(originY);
  expect(await nativeOwnerSnapshot(page)).toEqual(before);
});

test('O03 @guest all-sheets hidden-action 8D spotlight returns exact loss UUID without viewLevel write', async ({ page }) => {
  await start(page, 'fx-loss'); await metrics(page); await page.getByRole('combobox', { name: 'Активный лист', exact: true }).selectOption('h-ref'); await tab(page, 'losses').click(); await page.getByRole('checkbox', { name: 'Все листы', exact: true }).check();
  const originUrl = page.url(); const id = '00000000-0000-4000-8000-000000000001'; await page.locator(`[data-loss-id="${id}"]`).click();
  const before = await nativeOwnerSnapshot(page); const trigger = page.locator(`[data-spotlight-origin="loss-${id}"]`); await trigger.click();
  await expect(page.locator('.process-canvas [data-entity-id="a2"]')).toHaveClass(/selected/); await page.getByRole('button', { name: '← Вернуться к 8D', exact: true }).click();
  await expect(page).toHaveURL(originUrl); await expect(page.getByRole('checkbox', { name: 'Все листы', exact: true })).toBeChecked(); await expect(tab(page, 'losses')).toHaveAttribute('aria-selected', 'true'); await expect(page.locator(`[data-loss-id="${id}"]`)).toHaveAttribute('aria-pressed', 'true'); await expect(trigger).toBeFocused(); expect(await nativeOwnerSnapshot(page)).toEqual(before);
});

test('O04 @guest raw numeric draft survives local Shift/NZP/tab/sheet changes and Escape stays field-local', async ({ page }) => {
  await start(page); await metrics(page); await tab(page, 'shift').click(); await page.getByLabel('Источник отметок', { exact: true }).selectOption('manual');
  const fact = page.getByLabel('Факт на 20 мин', { exact: true }); await fact.press('ControlOrMeta+a'); await fact.pressSequentially('-');
  await expect(page.getByText('График неактуален: завершите числовой ввод.', { exact: true })).toBeVisible(); await expect(fact).toHaveValue('-');
  await page.getByRole('button', { name: 'Запасы (НЗП)', exact: true }).click(); await tab(page, 'summary').click(); await expect(page.getByRole('status').filter({ hasText: 'незавершённый' })).not.toHaveCount(0);
  await page.getByRole('combobox', { name: 'Активный лист', exact: true }).selectOption('flat-second'); await page.getByRole('combobox', { name: 'Активный лист', exact: true }).selectOption('flat-main'); await tab(page, 'shift').click(); await page.getByRole('button', { name: 'Хронометраж', exact: true }).click(); await expect(fact).toHaveValue('-');
  const before = await nativeOwnerSnapshot(page); await fact.focus(); await fact.press('Escape'); await expect(fact).toHaveValue(''); await expect(tab(page, 'shift')).toHaveAttribute('aria-selected', 'true'); expect(await nativeOwnerSnapshot(page)).toEqual(before);
});

test('O04 @guest Inspector decimal/blank and native Delete/Ctrl-Z do not delete entity', async ({ page }) => {
  await start(page, 'fx-h'); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'A'); await selectHierarchyObject(page, 'a1'); const field = page.getByLabel('Время', { exact: true }); const before = await nativeOwnerSnapshot(page);
  await field.press('ControlOrMeta+a'); await field.pressSequentially('1,'); await expect(field).toHaveValue('1,'); await field.press('Delete'); expect((await nativeDocument(page)).sheets[0]!.nodes.some(n => n.id === 'a1')).toBe(true); await field.press('ControlOrMeta+z'); await field.press('Escape'); await expect(field).toHaveValue('12'); expect(await nativeOwnerSnapshot(page)).toEqual(before);
});

const invalidCases = ['future', 'empty-H', 'duplicate-member', 'depth33', 'derived-port', 'other-sheet-invalid-H', 'canonical-over', 'numeric-overflow', 'malformed-json'] as const;
for (const kind of invalidCases) test(`H09 O05 @guest rejected import ${kind} keeps exact route/project/all IDB/outbox`, async ({ page }) => {
  await start(page, 'fx-h'); const before = await nativeOwnerSnapshot(page), url = page.url(); let incoming = hierarchyProject('fx-h'); let bytes: Buffer;
  switch (kind) {
    case 'future': incoming.schemaVersion = 99; incoming.sheets.forEach(s => { s.schemaVersion = 99; }); break;
    case 'empty-H': incoming.sheets[0]!.hierarchy = { containers: [] }; break;
    case 'duplicate-member': incoming.sheets[0]!.hierarchy!.containers[1]!.memberEntityIds.push('A'); break;
    case 'depth33': {
      incoming = hierarchyProject('fx-limit-depth-32'); const cs = incoming.sheets[0]!.hierarchy!.containers, leaf = cs.at(-1)!; const member = [...leaf.memberEntityIds]; leaf.memberEntityIds = []; cs.push({ id: 'depth33', title: 'Недопустимый уровень33', parentContainerId: leaf.id, memberEntityIds: member }); break;
    }
    case 'derived-port': (incoming.sheets[0]!.hierarchy as unknown as { ports: unknown[] }).ports = []; break;
    case 'other-sheet-invalid-H': incoming.sheets[1]!.hierarchy = { containers: [] }; break;
    case 'canonical-over': incoming = canonicalBudgetProject(2_000_001); break;
  }
  if (kind === 'numeric-overflow') bytes = Buffer.from(JSON.stringify(incoming).replace('"timeValue":12', '"timeValue":1e400')); else bytes = Buffer.from(kind === 'malformed-json' ? '{"schemaVersion":3,"sheets":[' : JSON.stringify(incoming));
  if (kind === 'numeric-overflow') expect(bytes.toString()).toContain('1e400'); const sourceBytes = Buffer.from(bytes);
  await page.getByLabel('Импорт JSON', { exact: true }).setInputFiles({ name: `negative-${kind}.json`, mimeType: 'application/json', buffer: bytes });
  await expect(page.locator('.global-error[role="alert"]')).toBeVisible(); await expect(page).toHaveURL(url); expect(await nativeOwnerSnapshot(page)).toEqual(before); expect(bytes).toEqual(sourceBytes);
});

test('H09 O05 @guest canonical exactly2_000_000 UTF8 accepted despite larger pretty raw file', async ({ page }) => {
  test.setTimeout(120_000); await guest(page); const incoming = canonicalBudgetProject(2_000_000); const raw = Buffer.from(JSON.stringify(incoming, null, 2)); expect(Buffer.byteLength(JSON.stringify(incoming), 'utf8')).toBe(2_000_000); expect(raw.length).toBeGreaterThan(2_000_000); expect(raw.length).toBeLessThan(10 * 1024 * 1024);
  await page.getByLabel('Импорт JSON', { exact: true }).setInputFiles({ name: 'canonical-utf8-boundary.json', mimeType: 'application/json', buffer: raw }); await expect(page.locator('.editor-layout')).toBeVisible(); expect((await nativeDocument(page)).sheets).toEqual(incoming.sheets);
});

test('H09 O05 @guest early raw10MiB and31-sheet guards preserve current project', async ({ page }) => {
  await start(page); const before = await nativeOwnerSnapshot(page), url = page.url(); const incoming = hierarchyProject('fx-loss-30-sheets'); const sheet = structuredClone(incoming.sheets[1]!); sheet.id = 'not-allowed-31'; incoming.sheets.push(sheet);
  for (const [name, buffer] of [['31-sheets.json', Buffer.from(JSON.stringify(incoming))], ['raw-over-10mib.json', Buffer.from(JSON.stringify(hierarchyProject('fx-flat')) + ' '.repeat(10 * 1024 * 1024))]] as const) {
    await page.getByLabel('Импорт JSON', { exact: true }).setInputFiles({ name, mimeType: 'application/json', buffer }); await expect(page.locator('.global-error[role="alert"]')).toBeVisible(); await expect(page).toHaveURL(url); expect(await nativeOwnerSnapshot(page)).toEqual(before); await page.locator('.global-error').getByRole('button', { name: 'Закрыть', exact: true }).click();
  }
});

async function keyboardReach(page: Page, target: Locator) {
  for (let n = 0; n < 150; n++) { if (await target.evaluateAll(nodes => nodes.some(node => node === document.activeElement))) return; await page.keyboard.press('Tab'); }
  throw new Error('Keyboard-only target not reached in150 tabs');
}
test('K1 @guest keyboard menus/Excel/H Open-Up/dialog focus/Metrics tab roving', async ({ page }, info) => {
  await start(page, 'fx-h');
  await keyboardReach(page, page.getByRole('link', { name: 'К рабочей области', exact: true })); await page.keyboard.press('Enter'); await expect(page.locator('#workspace-main')).toBeFocused();
  await keyboardReach(page, page.getByRole('navigation', { name: 'Главное меню' }).locator('summary', { hasText: /^Файл$/ })); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Escape');
  const objects = page.locator('.hierarchy-objects-toggle'); await keyboardReach(page, objects); await page.keyboard.press('Enter'); const open = page.locator('[data-hierarchy-trigger="open:P"]'); await keyboardReach(page, open); await page.keyboard.press('Enter');
  await keyboardReach(page, page.getByRole('button', { name: 'На уровень выше', exact: true })); await page.keyboard.press('Enter');
  const structure = page.getByLabel(/^Структура текущего уровня:/); await keyboardReach(page, structure); await page.keyboard.press('Enter'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); const dialog = page.getByRole('dialog', { name: 'Создать контейнер процесса', exact: true }); await expect(dialog).toBeVisible(); await expect(dialog.getByLabel('Название процесса')).toBeFocused();
  for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true); } await page.keyboard.press('Escape'); await expect(dialog).toBeHidden();
  await keyboardReach(page, page.getByRole('navigation', { name: 'Главное меню' }).getByRole('button', { name: 'Метрики', exact: true })); await page.keyboard.press('Enter');
  await keyboardReach(page, tab(page, 'summary')); await page.keyboard.press('ArrowRight'); await expect(tab(page, 'shift')).toBeFocused(); await expect(tab(page, 'shift')).toHaveAttribute('aria-selected', 'true'); await page.keyboard.press('End'); await expect(tab(page, 'losses')).toBeFocused(); await evidence(page, info, 'keyboard-flow');
});

for (const width of [1440, 390, 320, 768]) test(`HVIS O06 @guest @visual actual original layout bounded${width}`, async ({ page, browser }, info) => {
  test.setTimeout(120_000); const context = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: { width, height: width === 768 ? 1024 : 900 }, isMobile: width <= 390, hasTouch: width <= 768, locale: 'ru-RU', reducedMotion: 'reduce' }); const actual = await context.newPage(); const errors: string[] = []; actual.on('pageerror', e => errors.push(String(e)));
  try {
    await start(actual, width === 320 ? 'fx-limit-depth-32' : 'fx-loss'); await noPageOverflow(actual); await evidence(actual, info, `editor-${width}`);
    if (width === 320) {
      const cs = hierarchyProject('fx-limit-depth-32').sheets[0]!.hierarchy!.containers;
      // The full-path disclosure provides all32 levels without an unreadable breadcrumb strip.
      for (const c of cs) await hierarchyOpen(actual, c.id);
      await actual.getByLabel(/^Весь путь/).click(); await expect(actual.locator('.hierarchy-full-path button')).toHaveCount(33); await noPageOverflow(actual); await evidence(actual, info, 'path32-320'); await actual.keyboard.press('Escape');
    }
    if (width === 1440 || width === 390) { await hierarchyOpen(actual, 'P'); await hierarchyOpen(actual, 'A'); await selectHierarchyObject(actual, 'a1'); if (width === 390) { await actual.getByRole('button', { name: 'Свойства', exact: true }).click(); const canvas = actual.locator('.editor-canvas-column .canvas-area'); await expect(canvas).toBeVisible(); const bounds = await canvas.boundingBox(); expect(bounds?.height, 'mobile properties keep a usable map region').toBeGreaterThanOrEqual(288); } await noPageOverflow(actual); await evidence(actual, info, `properties-${width}`); await closeInspector(actual); }
    await metrics(actual); await noPageOverflow(actual); await evidence(actual, info, `metrics-${width}`); await inventory(actual); await noPageOverflow(actual); await evidence(actual, info, `nzp-${width}`); if (width === 320) { await importSynthetic(actual, hierarchyProject('fx-loss')); await metrics(actual); } await tab(actual, 'losses').click(); await actual.locator('[data-loss-id="00000000-0000-4000-8000-000000000001"]').click(); await actual.getByRole('button', { name: '3. Действие 8D', exact: true }).click(); await expect(actual.getByRole('button', { name: 'Применить к этой схеме', exact: true })).toBeVisible(); await noPageOverflow(actual); await evidence(actual, info, `8d-${width}`);
    expect(errors).toEqual([]);
  } finally { await context.close(); } void page;
});

test('HVIS @guest @visual text200 is measured font enlargement, separate from native browser zoom', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 }); await start(page); const dialog = await structureAction(page, 'Создать контейнер процесса'); await dialog.getByLabel('Название процесса').fill('Длинный синтетический заголовок '.repeat(5));
  const sizes = await page.evaluate(() => {
    const elements = [...document.querySelectorAll<HTMLElement>('body,button,input,select,textarea,td,th,h1,h2,h3,p,label,summary')];
    const before = elements.map(el => ({ el, size: parseFloat(getComputedStyle(el).fontSize) }));
    before.forEach(({el,size}) => { el.style.fontSize = `${size * 2}px`; });
    return before.filter(({el}) => el.getClientRects().length).map(({el,size}) => ({ before:size, after:parseFloat(getComputedStyle(el).fontSize) }));
  }); expect(sizes.length).toBeGreaterThan(5); expect(sizes.every(s => Math.abs(s.after - s.before * 2) < .1)).toBe(true); await noPageOverflow(page); await expect(dialog.getByLabel('Название процесса')).toBeVisible(); await expect(dialog.getByRole('button', { name: 'Отмена', exact: true })).toBeVisible(); await evidence(page, info, 'text200-h-dialog');
});
