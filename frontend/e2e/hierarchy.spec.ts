import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { analyzeSheet, computeInputHash } from '../src/engine';
import type { ProcessSheet, ProjectDocument } from '../src/types/domain';
import { hierarchyOracle as oracle } from './hierarchy-fixtures';
import { closeInspector, commit, createTeam, evidence, exportProject, guest, hierarchyNavigator, hierarchyOpen, hierarchyRoot, importSynthetic, installNativeIdbFault, mainMenu, menuAction, metrics, metricsTabNames, nativeDocument, nativeOwnerSnapshot, ownerForSession, projectId, releaseNativeIdbFault, revision, selectHierarchyObject, structureAction, syntheticFixture, waitRevision } from './helpers';

// No App/store success injection. Native IDB is read-only except named negative faults.
const errors = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const list: string[] = []; errors.set(page, list); page.on('pageerror', error => list.push(String(error))); });
test.afterEach(async ({ page }, info) => {
  await releaseNativeIdbFault(page);
  await info.attach('uncaught-page-errors', { body: JSON.stringify(errors.get(page) ?? []), contentType: 'application/json' });
  expect.soft(errors.get(page) ?? [], 'uncaught browser errors').toEqual([]);
});
const sheetOf = (doc: ProjectDocument) => doc.sheets.find(sheet => sheet.id === doc.activeSheetId)!;
const production = (sheet: ProcessSheet) => { const { hierarchy: _h, ...physical } = sheet; return physical; };
async function setup(page: Page, name = 'fx-h') { await guest(page); const input = await syntheticFixture(name); await importSynthetic(page, input); return input; }
async function apply(dialog: Locator) { await dialog.getByRole('button', { name: 'Применить', exact: true }).click(); await expect(dialog).toBeHidden(); }
async function consent(dialog: Locator) { await dialog.getByRole('checkbox', { name: 'Подтверждаю расформирование всех перечисленных контейнеров', exact: true }).check(); }
async function rename(page: Page, title: string) { const dialog = await structureAction(page, 'Переименовать'); await dialog.getByLabel('Название процесса', { exact: true }).fill(title); await apply(dialog); }
async function undo(page: Page) { await menuAction(page, 'Правка', 'Отменить'); }
async function redo(page: Page) { await menuAction(page, 'Правка', 'Повторить'); }
async function view(page: Page, mode: 'Схема' | 'КПСЦ') { await page.getByRole('button', { name: mode, exact: true }).click(); await expect(page.getByRole('button', { name: mode, exact: true })).toHaveAttribute('aria-pressed', 'true'); }
async function visibleIds(page: Page) { return await page.locator('.process-canvas [data-entity-id]').evaluateAll(elements => elements.map(el => el.getAttribute('data-entity-id')).sort()); }
async function closeNavigator(page: Page) { const panel = page.getByRole('complementary', { name: 'Навигатор редактора' }); if (await panel.isVisible()) await panel.getByRole('button', { name: 'К карте', exact: true }).click(); }
async function openFlow(page: Page, id: string) { const panel = await hierarchyNavigator(page, 'flows'); const button = panel.locator(`[data-hierarchy-flow="${id}"]`); await button.click(); if (await page.getByRole('button', { name: 'Свойства', exact: true }).isVisible()) await page.getByRole('button', { name: 'Свойства', exact: true }).click(); return button; }
async function checkCut(page: Page, owner: keyof typeof oracle.hierarchy.boundaryCuts, title: string) {
  const ports = await page.locator('.process-canvas [data-port-edge-id]').evaluateAll(nodes => nodes.map(el => ({ edge: el.getAttribute('data-port-edge-id')!, label: el.getAttribute('aria-label')! })));
  const expected = oracle.hierarchy.boundaryCuts[owner];
  expect(ports.filter(p => p.label.startsWith(`${title} · Вход · `)).map(p => p.edge).sort()).toEqual([...expected.in].sort());
  expect(ports.filter(p => p.label.startsWith(`${title} · Выход · `)).map(p => p.edge).sort()).toEqual([...expected.out].sort());
}

for (const width of [1440, 390]) test(`H01 @guest drill/select/own steps/Up, viewport${width}`, async ({ page, browser }, info) => {
  const context = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: { width, height: width === 390 ? 844 : 900 }, isMobile: width === 390, hasTouch: width === 390, locale: 'ru-RU' });
  const actual = await context.newPage(); const uncaught: string[] = []; actual.on('pageerror', e => uncaught.push(String(e)));
  try {
    await setup(actual, 'fx-flat'); const flatBefore = await nativeOwnerSnapshot(actual);
    const cancelled = await structureAction(actual, 'Создать контейнер процесса'); await cancelled.getByLabel('Название процесса').fill('Не сохранять'); await cancelled.getByRole('button', { name: 'Сбросить ввод', exact: true }).click();
    expect(await nativeOwnerSnapshot(actual)).toEqual(flatBefore);
    const create = await structureAction(actual, 'Создать контейнер процесса'); await create.getByLabel('Название процесса').fill('Новый тестовый процесс'); await create.getByRole('checkbox', { name: /Операция 45 с · flat-main_op_1/ }).check(); await apply(create);
    const created = sheetOf(await nativeDocument(actual)).hierarchy!.containers[0]!; expect(created.memberEntityIds).toEqual(['flat-main_op_1']); await expect.poll(() => actual.evaluate(() => history.state?.pfHierarchy?.entry.selection)).toEqual([created.id]);
    expect(await actual.evaluate(() => history.state?.pfHierarchy?.entry.focus)).toEqual({ kind: 'sheet' });
    await hierarchyNavigator(actual); await expect(actual.locator(`[data-hierarchy-trigger="open:${created.id}"]`)).toBeVisible();
    await importSynthetic(actual, await syntheticFixture('fx-h')); const before = await nativeOwnerSnapshot(actual);
    await selectHierarchyObject(actual, 'P'); expect(await actual.evaluate(() => history.state?.pfHierarchy?.entry.focus)).toEqual({ kind: 'sheet' });
    await hierarchyOpen(actual, 'P'); await hierarchyOpen(actual, 'D'); await hierarchyOpen(actual, 'C');
    expect(await visibleIds(actual)).toEqual(['c1', 'c2']);
    await actual.getByRole('button', { name: 'На уровень выше', exact: true }).click(); await expect.poll(() => actual.evaluate(() => history.state?.pfHierarchy?.entry.selection)).toEqual(['C']); await expect.poll(() => actual.evaluate(() => document.activeElement?.matches('[data-hierarchy-trigger="open:C"],.hierarchy-path h1') ?? false)).toBe(true); await hierarchyNavigator(actual);
    await expect(actual.locator('[data-hierarchy-trigger="open:C"]')).toBeVisible();
    await hierarchyRoot(actual); await hierarchyOpen(actual, 'P'); await hierarchyOpen(actual, 'A'); expect(await visibleIds(actual)).toEqual(['a1', 'a2']);
    await hierarchyRoot(actual); await hierarchyOpen(actual, 'B'); expect(await visibleIds(actual)).toEqual(['b1']);
    expect(await nativeOwnerSnapshot(actual)).toEqual(before); expect(uncaught).toEqual([]); await evidence(actual, info, `h01-${width}`);
  } finally { await context.close(); }
  void page;
});

for (const mode of ['Схема', 'КПСЦ'] as const) test(`H02 @guest exact original ports/parallel/nonconvex/Inspector ${mode}`, async ({ page }, info) => {
  await setup(page); await view(page, mode); const before = await nativeOwnerSnapshot(page);
  const rootIds = await page.locator('.process-canvas [data-edge-id]').evaluateAll(nodes => [...new Set(nodes.map(el => el.getAttribute('data-edge-id')))].sort());
  expect(rootIds).toEqual([...oracle.hierarchy.rootVisibleEdges].sort());
  await hierarchyOpen(page, 'P'); await checkCut(page, 'P', 'Процесс P'); await hierarchyOpen(page, 'D'); await checkCut(page, 'D', 'Подпроцесс D');
  await hierarchyOpen(page, 'C'); await checkCut(page, 'C', 'Группа C'); await expect(page.locator('.process-canvas [data-edge-id]')).toHaveCount(0); await expect(page.locator('[data-dependency-id]')).toHaveCount(0);
  await hierarchyRoot(page); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'A'); await checkCut(page, 'A', 'Группа A');
  await expect(page.locator('[data-dependency-id]')).toHaveAttribute('data-dependency-id', 'hdep:["A","a1","a2"]');
  for (const edge of oracle.hierarchy.parallelParameters) {
    const trigger = await openFlow(page, edge.id);
    await expect(page.getByLabel('Размер партии', { exact: true })).toHaveValue(String(edge.batchSize));
    await expect(page.getByLabel('Время переноса', { exact: true })).toHaveValue(String(edge.timeValue));
    await expect(page.getByLabel('Вместимость буфера', { exact: true })).toHaveValue(String(edge.bufferCapacity));
    await page.getByRole('button', { name: 'Вернуться к потоку', exact: true }).click(); await expect(trigger).toBeFocused();
  }
  expect(await nativeOwnerSnapshot(page)).toEqual(before); await evidence(page, info, `h02-${mode}`);
});

test('H02 @guest rejected wrapper/step endpoints and real ref-sheet navigation do not persist derived data', async ({ page }) => {
  await setup(page); const before = await nativeOwnerSnapshot(page);
  const palette = page.getByRole('complementary', { name: 'Каталог элементов' });
  await palette.getByRole('button', { name: 'Связь', exact: true }).click();
  await page.locator('.process-canvas [data-entity-id="W"]').click(); await page.locator('.process-canvas [data-entity-id="P"]').click();
  await expect(page.getByRole('alert')).toContainText('Соединяйте исходные производственные объекты');
  expect(await nativeOwnerSnapshot(page)).toEqual(before);
  await palette.getByRole('button', { name: 'Выбор', exact: true }).click(); await selectHierarchyObject(page, 'R');
  await expect(page.getByRole('button', { name: 'Открыть лист: Лист навигации R', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть лист: Лист навигации R', exact: true }).click();
  await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('sheet')).toBe('h-ref');
  // Changing active sheet is persisted independently; reference navigation never rewrites original edge arrays.
  expect((await nativeDocument(page)).sheets[0]!.edges).toEqual(before.projects[0]!.document.sheets[0]!.edges);
});

test('H03 @guest five structural intents/noop/reparent/dissolve exact undo and physical invariance', async ({ page }) => {
  await setup(page); await hierarchyOpen(page, 'P'); const start = await nativeDocument(page), sheet = start.sheets[0]!, rev = await revision(page);
  await rename(page, 'Процесс P'); expect(await revision(page)).toBe(rev);
  await rename(page, 'Переименованный P'); await waitRevision(page, rev + 1); expect(production((await nativeDocument(page)).sheets[0]!)).toEqual(production(sheet));
  await undo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(sheet); await redo(page); expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers[0]!.title).toBe('Переименованный P'); await undo(page);
  await hierarchyRoot(page); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'D');
  const reparent = await structureAction(page, 'Изменить родителя'); await reparent.getByLabel('Родительский контейнер').selectOption(''); await apply(reparent);
  expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers.find(c => c.id === 'D')!.parentContainerId).toBeNull(); await undo(page);
  await hierarchyRoot(page); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'D');
  const dissolve = await structureAction(page, 'Расформировать'); await expect(dissolve).toContainText('Участник C'); await consent(dissolve); await apply(dissolve);
  expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers).toEqual([{ id: 'P', title: 'Процесс P', parentContainerId: null, memberEntityIds: ['A', 'C'] }]);
  expect(production((await nativeDocument(page)).sheets[0]!)).toEqual(production(sheet)); await undo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(sheet);
});
for (const variant of ['sole', 'survivor'] as const) test(`H03 @guest exact cascade ${variant}, consent/reset/cancel and one whole undo`, async ({ page }, info) => {
  await setup(page, `fx-cascade-${variant}`); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'C'); await hierarchyOpen(page, 'D');
  const before = await nativeOwnerSnapshot(page), original = (await nativeDocument(page)).sheets[0]!, rev = await revision(page);
  const dialog = await structureAction(page, 'Изменить состав'); const member = dialog.getByRole('checkbox', { name: /Группа A · A/ }); await member.uncheck();
  const expected = variant === 'sole' ? ['D', 'C', 'P'] : ['D', 'C'];
  const ids = await dialog.locator('section ol li').allTextContents(); expect(ids.map(s => s.split(' · ').at(-1))).toEqual(expected);
  await expect(dialog.getByRole('button', { name: 'Применить', exact: true })).toBeDisabled(); await consent(dialog); await member.check(); await member.uncheck();
  await expect(dialog.getByRole('checkbox', { name: /^Подтверждаю расформирование/ })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click(); expect(await nativeOwnerSnapshot(page)).toEqual(before);
  const restored = await structureAction(page, 'Восстановить незавершённый ввод'); await consent(restored); await apply(restored); await waitRevision(page, rev + 1);
  const changed = (await nativeDocument(page)).sheets[0]!; expect(production(changed)).toEqual(production(original));
  if (variant === 'sole') expect(changed).not.toHaveProperty('hierarchy'); else expect(changed.hierarchy!.containers).toEqual([{ id: 'P', title: 'Предок P', parentContainerId: null, memberEntityIds: ['B'] }]);
  await undo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(original); await redo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(changed);
  await evidence(page, info, `cascade-${variant}`);
});

test('H04 @guest physical group copy remaps identities/dependency/membership and one undo', async ({ page }) => {
  await setup(page); await hierarchyOpen(page, 'P'); await selectHierarchyObject(page, 'A'); const before = (await nativeDocument(page)).sheets[0]!, rev = await revision(page);
  await menuAction(page, 'Правка', 'Копировать'); await menuAction(page, 'Правка', 'Вставить'); await waitRevision(page, rev + 1);
  const after = (await nativeDocument(page)).sheets[0]!, copy = after.groups.find(g => !before.groups.some(old => old.id === g.id))!;
  expect(copy).toBeDefined(); const steps = after.nodes.filter(n => n.stationGroupId === copy.id); expect(steps).toHaveLength(2); expect(steps.every(n => !['a1', 'a2'].includes(n.id))).toBe(true);
  const first = steps.find(n => n.stepNo === 1)!, second = steps.find(n => n.stepNo === 2)!; expect(second.dependsOnStepIds).toEqual([first.id]);
  expect(after.hierarchy!.containers.find(c => c.id === 'P')!.memberEntityIds).toEqual(['A', copy.id]); expect(after.edges).toEqual(before.edges);
  await undo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(before);
});
for (const entry of ['app', 'keyboard'] as const) test(`H04 @guest physical multi-delete exact preview/cancel/one undo via ${entry}`, async ({ page }) => {
  await setup(page, 'fx-cascade-survivor'); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'C'); await hierarchyOpen(page, 'D'); await selectHierarchyObject(page, 'A');
  const before = await nativeOwnerSnapshot(page), original = (await nativeDocument(page)).sheets[0]!, rev = await revision(page);
  if (entry === 'app') await menuAction(page, 'Правка', 'Удалить'); else { await closeNavigator(page); await page.locator('.process-canvas').click({ position: { x: 4, y: 4 } }); await selectHierarchyObject(page, 'A'); await closeNavigator(page); await page.locator('.hierarchy-path h1').focus(); await page.keyboard.press('Delete'); }
  const dialog = page.getByRole('dialog', { name: 'Удалить производственные объекты' }); await expect(dialog).toBeVisible();
  expect((await dialog.locator('section ul li').allTextContents()).sort()).toEqual(['A', 'a1', 'a2', 'e-wa', 'e-ab'].sort());
  expect((await dialog.locator('section ol li').allTextContents()).map(x => x.split(' · ').at(-1))).toEqual(['D', 'C']);
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click(); expect(await nativeOwnerSnapshot(page)).toEqual(before);
  await menuAction(page, 'Правка', 'Удалить'); await consent(dialog); await apply(dialog); await waitRevision(page, rev + 1);
  expect((await nativeDocument(page)).sheets[0]!.groups.map(g => g.id)).toEqual(['B']); await undo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(original);
});

test('H04 @guest wrapper keyboard never invents physical copy/arrows/history; Delete opens dissolve', async ({ page }) => {
  await setup(page); await hierarchyOpen(page, 'P'); await rename(page, 'Известное предыдущее изменение'); await hierarchyRoot(page); await selectHierarchyObject(page, 'P'); await closeNavigator(page); await closeInspector(page); const before = await nativeOwnerSnapshot(page);
  await page.locator('.hierarchy-path h1').focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ControlOrMeta+c'); await page.keyboard.press('ControlOrMeta+v');
  expect(await nativeOwnerSnapshot(page)).toEqual(before); await page.keyboard.press('Delete');
  const dialog = page.getByRole('dialog', { name: 'Расформировать процесс', exact: true }); await expect(dialog).toBeVisible(); await dialog.getByRole('button', { name: 'Отмена', exact: true }).click(); expect(await nativeOwnerSnapshot(page)).toEqual(before); await undo(page); expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers[0]!.title).toBe('Процесс P');
});

test('H05 @guest actual two-tab durable same-hash stale preview preserves raw draft', async ({ page, context }, info) => {
  await setup(page); await hierarchyOpen(page, 'P'); const doc = await nativeDocument(page), originalHash = computeInputHash(doc.sheets[0]!);
  const dialog = await structureAction(page, 'Переименовать'); await dialog.getByLabel('Название процесса').fill('Черновик страницы A');
  const second = await context.newPage();
  try {
    await second.goto(page.url()); await expect(second.locator('.editor-layout')).toBeVisible(); await hierarchyOpen(second, 'P'); await rename(second, 'Долговечное имя страницы B');
    const latest = await nativeOwnerSnapshot(second); expect(computeInputHash((await nativeDocument(second)).sheets[0]!)).toBe(originalHash);
    await dialog.getByRole('button', { name: 'Применить', exact: true }).click(); await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Название процесса')).toHaveValue('Черновик страницы A'); await expect(dialog).toContainText(/измен|устар|обнов/i); expect(await nativeOwnerSnapshot(page)).toEqual(latest);
    await dialog.getByRole('button', { name: 'Обновить просмотр', exact: true }).click(); const rev = await revision(page); await apply(dialog); await waitRevision(page, rev + 1);
    expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers[0]!.title).toBe('Черновик страницы A'); await evidence(page, info, 'h05-refreshed');
  } finally { await second.close(); }
});

test('H06 @guest @fault held native IDB: one pending submit, blocked close, durable success only after release', async ({ page }, info) => {
  await setup(page); await hierarchyOpen(page, 'P'); const rev = await revision(page); const dialog = await structureAction(page, 'Переименовать'); await dialog.getByLabel('Название процесса').fill('Одно сохранение');
  await installNativeIdbFault(page, 'held');
  try {
    await dialog.getByRole('button', { name: 'Применить', exact: true }).focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await expect(dialog).toHaveAttribute('aria-busy', 'true'); await expect(dialog.getByRole('button', { name: 'Закрыть диалог' })).toBeDisabled(); await page.keyboard.press('Escape'); await expect(dialog).toBeVisible(); await evidence(page, info, 'h06-pending');
  } finally { await releaseNativeIdbFault(page); }
  await expect(dialog).toBeHidden(); await waitRevision(page, rev + 1); expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers[0]!.title).toBe('Одно сохранение');
  await undo(page); expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers[0]!.title).toBe('Процесс P');
});

test('H06 @guest @fault one-shot native quota failure retains raw UUID and retries once', async ({ page }) => {
  await setup(page, 'fx-flat'); const before = await nativeOwnerSnapshot(page), rev = await revision(page); await installNativeIdbFault(page, 'quota');
  try {
    const dialog = await structureAction(page, 'Создать контейнер процесса'); await dialog.getByLabel('Название процесса').fill('Повтор после ошибки'); await dialog.getByRole('checkbox', { name: /Операция 45 с · flat-main_op_1/ }).check();
    const uuid = await page.evaluate(() => (window as unknown as { __pfH5Fault: { ids: string[] } }).__pfH5Fault.ids[0]); expect(uuid).toBeTruthy();
    await dialog.getByRole('button', { name: 'Применить', exact: true }).click(); await expect(dialog.getByRole('alert')).toContainText('H5 negative fault'); await expect(dialog.getByLabel('Название процесса')).toHaveValue('Повтор после ошибки'); expect(await nativeOwnerSnapshot(page)).toEqual(before);
    await apply(dialog); await waitRevision(page, rev + 1); expect((await nativeDocument(page)).sheets[0]!.hierarchy!.containers).toEqual([{ id: uuid, title: 'Повтор после ошибки', parentContainerId: null, memberEntityIds: ['flat-main_op_1'] }]);
  } finally { await releaseNativeIdbFault(page); }
});

test('H07 @guest equal IDs in projects/sheets isolate H focus/search/drafts', async ({ page }) => {
  await setup(page, 'fx-scope-a'); const idA = projectId(page); await hierarchyOpen(page, 'P');
  const draft = await structureAction(page, 'Переименовать'); await draft.getByLabel('Название процесса').fill('Черновик только A/main'); await draft.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByRole('tablist', { name: 'Листы проекта' }).getByRole('tab', { selected: true }).press('End'); await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.slice(1)).get('sheet')).toBe('shared-second'); await hierarchyNavigator(page); await expect(page.getByRole('button', { name: 'Восстановить незавершённый ввод', exact: true })).toHaveCount(0);
  await importSynthetic(page, await syntheticFixture('fx-scope-b')); const idB = projectId(page); expect(idB).not.toBe(idA); await hierarchyNavigator(page);
  await expect(page.getByRole('button', { name: 'На уровень выше', exact: true })).toHaveCount(0); await expect(page.getByLabel('Поиск объектов')).toHaveValue('');
  await page.getByLabel(/^Структура текущего уровня:/).click(); await expect(page.getByRole('button', { name: 'Восстановить незавершённый ввод', exact: true })).toHaveCount(0); await page.keyboard.press('Escape');
  await menuAction(page, 'Файл', 'Мои проекты'); await page.getByRole('button', { name: 'FX-SCOPE — контекст A', exact: true }).click(); expect(projectId(page)).toBe(idA);
  expect((await nativeOwnerSnapshot(page)).projects).toHaveLength(2);
});

for (const width of [1440, 390]) test(`H08 @guest Q0 real fractional slice survives H/flow/Inspector/Scheme-KPSC ${width}`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 }); await setup(page, 'fx-q0'); const before = await nativeOwnerSnapshot(page);
  const panel = page.locator('details.buffer-playback');
  const show = async () => { if (!(await panel.evaluate(el => (el as HTMLDetailsElement).open))) await page.getByRole('button', { name: 'Очереди модели', exact: true }).click(); await expect(panel).toHaveAttribute('open', ''); };
  const assertSlice = async (time: number) => {
    await show(); await panel.getByLabel('Время модели, с', { exact: true }).fill(String(time).replace('.', ',')); await panel.getByLabel('Время модели, с', { exact: true }).press('Enter');
    const table = panel.locator('details.buffer-playback-table'); if (!(await table.evaluate(el => (el as HTMLDetailsElement).open))) await table.locator('summary').click();
    const expected = oracle.q0.snapshots.find(s => s.timeSec === time)!.states!;
    await expect.poll(() => table.locator('[data-buffer-row]').evaluateAll(rows => rows.map(row => ({ edgeId: row.getAttribute('data-buffer-row'), values: [...row.querySelectorAll('td')].map(cell => Number(cell.textContent)) })))).toEqual(expected.map(s => ({ edgeId: s.edgeId, values: [s.receivedQty, s.readyQty, s.inTransitQty] })));
    const annotations = await page.locator('[data-buffer-edge-id]').evaluateAll(nodes => nodes.map(el => el.getAttribute('data-buffer-edge-id')!)); expect(new Set(annotations).size).toBe(annotations.length); expect(annotations.every(id => oracle.q0.numericEdgeIds.includes(id as typeof oracle.q0.numericEdgeIds[number]))).toBe(true);
    await expect(panel.getByText(`На карте ${annotations.length} из 2 подписей. Все значения — в таблице очередей`, { exact: true })).toBeVisible();
  };
  await assertSlice(0); await assertSlice(.125); await hierarchyOpen(page, 'Q'); await view(page, 'КПСЦ'); await assertSlice(.125);
  await openFlow(page, 'q0-main_edge_1'); await page.getByRole('button', { name: 'Вернуться к потоку', exact: true }).click(); await assertSlice(.125); await hierarchyRoot(page); await view(page, 'Схема'); await assertSlice(1200);
  expect(await nativeOwnerSnapshot(page)).toEqual(before); await evidence(page, info, `h08-${width}`);
});

test('HNAV @guest native same-hash Back/Forward restores exact entry selection/viewport and legacy fallback', async ({ page }) => {
  await setup(page); await hierarchyOpen(page, 'P'); await selectHierarchyObject(page, 'A'); await closeNavigator(page); await page.getByRole('button', { name: 'Увеличить масштаб' }).click();
  const accepted = await page.evaluate(() => structuredClone(history.state)), before = await nativeOwnerSnapshot(page); await metrics(page); await page.goBack(); await expect(page.locator('.editor-layout')).toBeVisible();
  await expect.poll(() => page.evaluate(() => history.state.pfHierarchy.entry)).toEqual(accepted.pfHierarchy.entry);
  expect(await page.locator('.process-canvas > g').first().getAttribute('transform')).toContain('scale(1.1)'); await hierarchyOpen(page, 'A'); const nested = await page.evaluate(() => structuredClone(history.state));
  await page.goBack(); await expect.poll(() => page.evaluate(() => history.state.pfHierarchy.entry.focus)).toEqual({ kind: 'container', containerId: 'P' }); await page.goForward(); await expect.poll(() => page.evaluate(() => history.state.pfHierarchy.entry)).toEqual(nested.pfHierarchy.entry);
  // Negative legacy-history metadata specimen; no domain/storage injection or synthetic popstate.
  await page.evaluate(() => { const { pfHierarchy: _h, ...other } = history.state; history.replaceState({ ...other, h5Unrelated: 'preserved' }, ''); });
  await metrics(page); await page.goBack(); await expect(page.locator('.editor-layout')).toBeVisible(); await expect(page.getByRole('button', { name: 'На уровень выше' })).toHaveCount(0); expect(await page.evaluate(() => history.state.h5Unrelated)).toBe('preserved'); expect(await nativeOwnerSnapshot(page)).toEqual(before);
});

test('HNAV @guest native dirty Back guard Continue/Discard keeps accepted H entry', async ({ page }) => {
  await setup(page); await hierarchyOpen(page, 'P'); await selectHierarchyObject(page, 'A'); await closeNavigator(page);
  const inspector = page.locator('.inspector-wrap'); await inspector.locator('details.map-problem-list > summary').click(); await inspector.getByRole('button', { name: 'Зафиксировать проблему', exact: true }).click();
  const problem = page.getByRole('dialog', { name: 'Зафиксировать проблему', exact: true }); await problem.getByLabel('Наблюдение', { exact: true }).fill('Незавершённое синтетическое наблюдение');
  const index = await page.evaluate(() => history.state.pfNavigationIndex), before = await nativeOwnerSnapshot(page); await page.goBack();
  const guard = page.getByRole('region', { name: 'Несохранённая проблема' }); await expect(guard).toBeVisible(); expect(await page.evaluate(() => history.state.pfNavigationIndex)).toBe(index); await guard.getByRole('button', { name: 'Продолжить ввод', exact: true }).click(); await expect(problem.getByLabel('Наблюдение')).toHaveValue('Незавершённое синтетическое наблюдение');
  await page.goBack(); await guard.getByRole('button', { name: 'Сбросить и перейти', exact: true }).click(); await expect(problem).toBeHidden(); await expect.poll(() => page.evaluate(() => history.state.pfHierarchy.entry.focus)).toEqual({ kind: 'sheet' }); expect(await nativeOwnerSnapshot(page)).toEqual(before);
});

test('H09 @guest durable H reload/export/UI reimport and local snapshot exact input', async ({ page }) => {
  await setup(page); const input = await nativeDocument(page); await page.reload(); await expect(page.locator('.editor-layout')).toBeVisible(); expect((await exportProject(page)).sheets).toEqual(input.sheets);
  await menuAction(page, 'Файл', 'Сохранить снимок локально'); await expect.poll(async () => (await nativeOwnerSnapshot(page)).draftRuns.length).toBe(1);
  expect((await nativeOwnerSnapshot(page)).draftRuns[0]!.run.inputSnapshot).toEqual(input.sheets[0]);
  await menuAction(page, 'Файл', 'Локальные снимки'); const dialog = page.getByRole('dialog', { name: 'Локальные снимки расчёта', exact: true });
  const download = page.waitForEvent('download'); await dialog.getByRole('button', { name: 'Экспорт снимка JSON', exact: true }).click(); const saved = JSON.parse(await readFile((await (await download).path())!, 'utf8')) as { inputSnapshot: ProcessSheet };
  expect(saved.inputSnapshot).toEqual(input.sheets[0]); await dialog.getByRole('button', { name: 'Закрыть диалог' }).click();
  const oldId = projectId(page); await importSynthetic(page, await exportProject(page)); expect(projectId(page)).not.toBe(oldId); expect((await nativeDocument(page)).sheets).toEqual(input.sheets);
  const legacy = await syntheticFixture('fx-flat'); legacy.schemaVersion = 2; legacy.sheets.forEach(s => { s.schemaVersion = 2; }); await importSynthetic(page, legacy); expect((await nativeDocument(page)).schemaVersion).toBe(3); expect((await nativeDocument(page)).sheets.every(s => s.schemaVersion === 3 && !s.hierarchy)).toBe(true);
});

test('HREC @guest @fault stored-invalid H recovery preserves raw/physical data and blocks edits/snapshot/undo', async ({ page }, info) => {
  await setup(page); const id = projectId(page);
  // Deliberate negative corruption AFTER successful real UI import. Never a successful store setup.
  await page.evaluate(async pid => { const db = await new Promise<IDBDatabase>((resolve, reject) => { const r = indexedDB.open('process_factory_db'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); try { const tx = db.transaction('projects', 'readwrite'), store = tx.objectStore('projects'), request = store.get(['guest', pid]); request.onsuccess = () => { const row = request.result; row.document.sheets[0].hierarchy.containers[1].memberEntityIds.push('A'); store.put(row); }; await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error); }); } finally { db.close(); } }, id);
  const raw = await nativeOwnerSnapshot(page), physical = production(raw.projects[0]!.document.sheets[0]!); await page.reload(); await expect(page.getByRole('alert').filter({ hasText: 'Доступен просмотр для восстановления' })).toBeVisible();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Экспорт исходного JSON', exact: true }).click(); const exported = JSON.parse(await readFile((await (await download).path())!, 'utf8')) as ProjectDocument;
  const expected = structuredClone(raw.projects[0]!.document); delete expected.syncMetadata; expect(exported).toEqual(expected); expect(production(exported.sheets[0]!)).toEqual(physical);
  await selectHierarchyObject(page, 'A'); await expect(page.getByLabel('Название', { exact: true })).toBeDisabled(); await expect(page.getByRole('button', { name: '+ Новый лист', exact: true })).toBeDisabled(); await menuAction(page, 'Файл', 'Локальные снимки'); await page.getByRole('dialog').getByRole('button', { name: 'Закрыть диалог' }).click();
  await mainMenu(page); const edit = page.getByRole('navigation', { name: 'Главное меню' }).locator('details').filter({ has: page.locator('summary', { hasText: /^Правка$/ }) }); await edit.locator('summary').click(); await expect(edit.getByRole('button', { name: 'Отменить', exact: true })).toBeDisabled(); await page.keyboard.press('Escape'); await metrics(page); await expect(page.getByRole('button', { name: 'Запустить прогон приёмки' })).toBeDisabled(); expect(await nativeOwnerSnapshot(page)).toEqual(raw); await evidence(page, info, 'hrec');
});

test('H07 @live checker traverses real H/flows/Q0 while UI/API deny mutations', async ({ page, browser, request }) => {
  test.setTimeout(180_000); const session = await createTeam(page), headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  const input = await syntheticFixture('fx-cascade-survivor'); await importProjectForTeam(page, input); const id = projectId(page);
  const invite = await request.post(`/api/teams/${session.user.team_id}/invites`, { headers, data: { role: 'checker' } }); expect(invite.status()).toBe(201); const code = (await invite.json() as { invite_code: string }).invite_code;
  const context = await browser.newContext({ baseURL: new URL('/', page.url()).href, locale: 'ru-RU' });
  try {
    const checker = await context.newPage(); await checker.goto('/'); await checker.getByRole('tab', { name: 'По приглашению', exact: true }).click(); await checker.getByLabel('Код приглашения').fill(code); await checker.getByLabel('Логин команды').fill(`h5_checker_${Date.now().toString(36)}`); await checker.getByLabel('Пароль', { exact: true }).fill('H5-disposable-checker-password');
    const joined = checker.waitForResponse(r => r.url().endsWith('/api/auth/join') && r.request().method() === 'POST'); await checker.getByRole('button', { name: 'Присоединиться', exact: true }).click(); const response = await joined; expect(response.status()).toBe(201); const checkerSession = await response.json() as typeof session;
    await checker.getByRole('button', { name: input.name, exact: true }).click(); const before = await request.get(`/api/projects/${id}`, { headers }); expect(before.status()).toBe(200); const server = await before.json();
    await hierarchyOpen(checker, 'P'); await hierarchyOpen(checker, 'C'); await hierarchyOpen(checker, 'D'); await hierarchyOpen(checker, 'A'); await openFlow(checker, 'e-wa'); await expect(checker.getByLabel('Размер партии')).toBeDisabled(); await checker.getByRole('button', { name: 'Вернуться к потоку', exact: true }).click(); await checker.getByRole('button', { name: 'Очереди модели', exact: true }).click(); const time = checker.locator('details.buffer-playback').getByLabel('Время модели, с', { exact: true }); await expect(time).toBeEnabled(); await time.fill('1'); await time.press('Enter'); await expect(time).toHaveValue('1'); await checker.getByRole('button', { name: 'Очереди модели', exact: true }).click();
    await checker.getByLabel(/^Структура текущего уровня:/).click(); await expect(checker.getByRole('button', { name: 'Создать контейнер процесса', exact: true })).toBeDisabled(); await checker.keyboard.press('Escape');
    const denied = await request.put(`/api/projects/${id}`, { headers: { Authorization: `Bearer ${checkerSession.access_token}`, 'X-Requested-With': 'XMLHttpRequest' }, data: { expected_version: server.version, name: server.name, schema_version: server.schema_version, active_sheet_id: server.active_sheet_id, compare_baseline_sheet_id: server.compare_baseline_sheet_id, sheets: server.sheets } }); expect(denied.status()).toBe(403);
    expect(await (await request.get(`/api/projects/${id}`, { headers })).json()).toEqual(server);
  } finally { await context.close(); await request.delete(`/api/projects/${id}`, { headers }); }
});
async function importProjectForTeam(page: Page, input: ProjectDocument) { const response = page.waitForResponse(r => r.url().endsWith('/api/projects') && r.request().method() === 'POST'); await page.getByLabel('Импорт JSON', { exact: true }).setInputFiles({ name: 'synthetic-h-team.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(input)) }); expect((await response).status()).toBe(201); await expect(page.locator('.editor-layout')).toBeVisible(); }

test('H09 @live H-bearing real API create/PUT/GET/run preserves exact durable whole sheet', async ({ page, request }) => {
  test.setTimeout(180_000); const session = await createTeam(page), headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' }; const input = await syntheticFixture('fx-cascade-survivor'); await importProjectForTeam(page, input); const id = projectId(page);
  try {
    await hierarchyOpen(page, 'P'); await rename(page, 'Серверный H-процесс'); await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    const remote = await request.get(`/api/projects/${id}`, { headers }); expect(remote.status()).toBe(200); const document = await remote.json(); expect(document.sheets[0].hierarchy.containers[0].title).toBe('Серверный H-процесс');
    await metrics(page); await page.getByRole('button', { name: 'Запустить прогон приёмки' }).click(); const check = page.getByRole('dialog', { name: 'Проверка расчёта и история' }); await check.getByRole('button', { name: 'Сохранить прогон и проверить на сервере' }).click(); await expect(check.locator('.mx-server-result')).toBeVisible();
    const runs = await request.get(`/api/projects/${id}/runs`, { headers }); expect(runs.status()).toBe(200); const list = await runs.json(); expect(list.items).toHaveLength(1); const run = await request.get(`/api/projects/${id}/runs/${list.items[0].id}`, { headers }); expect(run.status()).toBe(200); expect((await run.json()).input_snapshot).toEqual(document.sheets[0]);
    const owner = await ownerForSession(session); expect((await nativeOwnerSnapshot(page, owner)).outbox).toEqual([]);
  } finally { await request.delete(`/api/projects/${id}`, { headers }); }
});

test('H03 @guest explicit membership transfer shows full paths and keeps group action assignment', async ({ page }) => {
  await setup(page); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'D'); const original = (await nativeDocument(page)).sheets[0]!;
  const dialog = await structureAction(page, 'Изменить состав'); await dialog.getByRole('checkbox', { name: /Группа A · A/ }).check();
  await expect(dialog).toContainText('Перенести из Синтетика H — основной лист / Процесс P');
  await expect(dialog.getByRole('region', { name: 'Предварительный просмотр' })).toContainText('Подпроцесс D'); await apply(dialog);
  const after = (await nativeDocument(page)).sheets[0]!; expect(after.hierarchy!.containers.find(c => c.id === 'P')!.memberEntityIds).toEqual([]); expect(after.hierarchy!.containers.find(c => c.id === 'D')!.memberEntityIds).toEqual(['C', 'A']); expect(production(after)).toEqual(production(original)); await undo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(original);
});

test('H04 @guest actual additive multi-selection deletes A+B with exact whole cascade and undo', async ({ page }) => {
  await setup(page, 'fx-cascade-survivor');
  // Flat Stations is a supported presentation; it makes both production groups selectable.
  await page.getByRole('complementary', { name: 'Каталог элементов' }).getByRole('button', { name: 'Столы', exact: true }).click();
  await selectHierarchyObject(page, 'A'); await selectHierarchyObject(page, 'B', true); const before = await nativeOwnerSnapshot(page), original = (await nativeDocument(page)).sheets[0]!, rev = await revision(page);
  await menuAction(page, 'Правка', 'Удалить'); const dialog = page.getByRole('dialog', { name: 'Удалить производственные объекты', exact: true });
  expect((await dialog.locator('section ul li').allTextContents()).sort()).toEqual(['A', 'B', 'a1', 'a2', 'b1', 'e-wa', 'e-ab', 'e-bo'].sort());
  expect((await dialog.locator('section ol li').allTextContents()).map(x => x.split(' · ').at(-1))).toEqual(['D', 'C', 'P']);
  await dialog.getByRole('button', { name: 'Отмена', exact: true }).click(); expect(await nativeOwnerSnapshot(page)).toEqual(before);
  await menuAction(page, 'Правка', 'Удалить'); await consent(dialog); await apply(dialog); await waitRevision(page, rev + 1); expect((await nativeDocument(page)).sheets[0]).not.toHaveProperty('hierarchy'); expect((await nativeDocument(page)).sheets[0]!.groups).toEqual([]); await undo(page); expect((await nativeDocument(page)).sheets[0]).toEqual(original);
});

test('HNAV @guest deleted current descendant falls to nearest live ancestor with explanation', async ({ page, context }) => {
  await setup(page); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'D'); await hierarchyOpen(page, 'C'); const second = await context.newPage();
  try {
    await second.goto(page.url()); await expect(second.locator('.editor-layout')).toBeVisible(); await hierarchyOpen(second, 'P'); await hierarchyOpen(second, 'D'); await selectHierarchyObject(second, 'C'); await menuAction(second, 'Правка', 'Удалить'); const dialog = second.getByRole('dialog', { name: 'Удалить производственные объекты' }); await consent(dialog); await apply(dialog);
    await page.reload(); await expect(page.locator('.editor-layout')).toBeVisible(); await expect(page.locator('.editor-announcement')).toContainText(/измен|недоступ|нет|удал/i); await expect.poll(() => page.evaluate(() => history.state.pfHierarchy.entry.focus)).toEqual({ kind: 'container', containerId: 'P' });
  } finally { await second.close(); }
});

test('H07 @live actual owner A-B-A clears hidden hierarchy draft and navigation', async ({ page }) => {
  test.setTimeout(180_000); const first = await createTeam(page); const input = await syntheticFixture('fx-cascade-survivor'); input.name = `H5 owner A ${Date.now().toString(36)}`; await importProjectForTeam(page, input); const id = projectId(page);
  await hierarchyOpen(page, 'P'); const dialog = await structureAction(page, 'Переименовать'); await dialog.getByLabel('Название процесса').fill('Не переносить между owner generations'); await dialog.getByRole('button', { name: 'Отмена', exact: true }).click(); await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await createTeam(page); await expect(page.getByRole('button', { name: input.name, exact: true })).toHaveCount(0); await page.getByRole('button', { name: 'Выйти', exact: true }).click();
  await page.getByLabel('Логин команды', { exact: true }).fill(first.user.login); await page.getByLabel('Пароль', { exact: true }).fill('E2e-test-password-5729'); await page.getByRole('button', { name: 'Войти', exact: true }).click(); await page.getByRole('button', { name: input.name, exact: true }).click(); expect(projectId(page)).toBe(id);
  await expect(page.getByRole('button', { name: 'На уровень выше', exact: true })).toHaveCount(0); await page.getByLabel(/^Структура текущего уровня:/).click(); await expect(page.getByRole('button', { name: 'Восстановить незавершённый ввод', exact: true })).toHaveCount(0);
});

test('H09 @live @prod H survives true offline reload and explicit real409 local-sheet copy', async ({ page, context, request }) => {
  test.skip(process.env.PF_E2E_PRODUCTION !== '1', 'Explicit prerequisite: fresh production SW and actual disposable API/DB; never Vite.');
  test.setTimeout(180_000); const session = await createTeam(page), headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' }, owner = await ownerForSession(session);
  await importProjectForTeam(page, await syntheticFixture('fx-cascade-survivor')); const id = projectId(page);
  try {
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible(); await page.evaluate(async () => { await navigator.serviceWorker.ready; }); await page.reload(); await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const remote = await (await request.get(`/api/projects/${id}`, { headers })).json(); await context.setOffline(true); await hierarchyOpen(page, 'P'); await rename(page, 'Локальное H offline');
    const pending = await nativeOwnerSnapshot(page, owner); expect(pending.outbox).toHaveLength(1); expect(pending.outbox[0]!.operation.expectedServerVersion).toBe(remote.version); const local = pending.projects.find(p => p.id === id)!.document.sheets[0]!;
    await page.reload(); await expect(page.locator('.editor-layout')).toBeVisible(); expect((await nativeDocument(page, owner)).sheets[0]).toEqual(local);
    const serverSheets = structuredClone(remote.sheets); serverSheets[0].hierarchy.containers[0].title = 'Серверное H concurrent';
    const updated = await request.put(`/api/projects/${id}`, { headers, data: { expected_version: remote.version, name: remote.name, schema_version: remote.schema_version, active_sheet_id: remote.active_sheet_id, compare_baseline_sheet_id: remote.compare_baseline_sheet_id, sheets: serverSheets } }); expect(updated.status()).toBe(200);
    await context.setOffline(false); await page.getByRole('button', { name: 'Конфликт версий', exact: true }).click(); const conflict = page.getByRole('dialog', { name: 'Синхронизация и сохранение', exact: true }); await conflict.getByRole('button', { name: 'Создать копию листа', exact: true }).click(); await conflict.getByRole('button', { name: 'Подтвердить решение графа', exact: true }).click(); await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    const result = await (await request.get(`/api/projects/${id}`, { headers })).json(); expect(result.sheets).toHaveLength(2); expect(result.sheets[0].hierarchy.containers[0].title).toBe('Серверное H concurrent'); expect(result.sheets[1].hierarchy.containers[0].title).toBe('Локальное H offline'); expect(production(result.sheets[1])).toMatchObject({ nodes: local.nodes, edges: local.edges, groups: local.groups }); expect((await nativeOwnerSnapshot(page, owner)).outbox).toEqual([]);
  } finally { await context.setOffline(false); await request.delete(`/api/projects/${id}`, { headers }); }
});

test('H08 @guest unsupported real finite input retains H and explains absent queues without fake zeros', async ({ page }) => {
  await setup(page, 'fx-q0-no-stock'); const before = await nativeOwnerSnapshot(page); await hierarchyOpen(page, 'Q'); await page.getByRole('button', { name: 'Очереди модели', exact: true }).click();
  const panel = page.locator('details.buffer-playback'); await expect(panel).toContainText('Очереди недоступны'); await expect(panel.getByRole('slider')).toHaveCount(0); await expect(panel.getByRole('table')).toHaveCount(0); await expect(page.locator('[data-buffer-edge-id]')).toHaveCount(0); expect(await nativeOwnerSnapshot(page)).toEqual(before);
});


test('H04 @guest stale physical delete rejects the latest durable revision without partial cleanup', async ({ page, context }) => {
  await setup(page, 'fx-cascade-survivor'); await hierarchyOpen(page, 'P'); await hierarchyOpen(page, 'C'); await hierarchyOpen(page, 'D'); await selectHierarchyObject(page, 'A'); await menuAction(page, 'Правка', 'Удалить');
  const dialog = page.getByRole('dialog', { name: 'Удалить производственные объекты', exact: true }); await consent(dialog); const second = await context.newPage();
  try {
    await second.goto(page.url()); await expect(second.locator('.editor-layout')).toBeVisible(); await hierarchyOpen(second, 'P'); await rename(second, 'Другая durable revision'); const latest = await nativeOwnerSnapshot(second);
    const submit = dialog.getByRole('button', { name: 'Применить', exact: true });
    if (await submit.isEnabled()) await submit.click();
    await expect(dialog).toBeVisible(); await expect(dialog).toContainText(/измен|устар|обнов/i); expect(await nativeOwnerSnapshot(page)).toEqual(latest);
    expect((await dialog.locator('section ul li').allTextContents()).sort()).toEqual(['A', 'a1', 'a2', 'e-wa', 'e-ab'].sort()); await expect(dialog.getByRole('button', { name: 'Обновить просмотр', exact: true })).toBeVisible();
  } finally { await second.close(); }
});

test('HNAV @guest validator reveals the actual hidden step without persisting viewLevel or H', async ({ page }) => {
  await guest(page); const input = await syntheticFixture('fx-h'); input.sheets[0]!.nodes.find(node => node.id === 'a2')!.timeValue = null;
  const diagnostic = analyzeSheet(input.sheets[0]!).errors.find(issue => issue.entityIds.includes('a2')); expect(diagnostic).toBeDefined();
  await importSynthetic(page, input); const before = await nativeOwnerSnapshot(page); await page.getByRole('button', { name: /^Ошибок:/ }).click(); await page.getByRole('region', { name: 'Диагностика', exact: true }).getByRole('button', { name: diagnostic!.messageRu, exact: true }).click();
  await expect(page.locator('.process-canvas [data-entity-id="a2"]')).toBeVisible(); await expect(page.locator('.process-canvas [data-entity-id="a2"]')).toHaveClass(/selected/); await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Действие A2'); expect(await nativeOwnerSnapshot(page)).toEqual(before);
});
