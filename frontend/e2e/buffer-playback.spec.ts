import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { analyzeSheet, edgeBuffersAt } from '../src/engine';
import type { ProcessSheet, ProjectDocument } from '../src/types/domain';
import { chooseObject, commit, createTeam, exportProject, guest, importProject, projectFixture, projectId } from './helpers';

const artifacts = '/tmp/pf-q0-buffer-playback';
const timeText = (time: number) => String(time).replace('.', ',');
const panel = (page: Page) => page.locator('details.buffer-playback');
const timeField = (page: Page) => panel(page).getByLabel('Время модели, с', { exact: true });
const tableDetails = (page: Page) => panel(page).locator('details.buffer-playback-table');
const pageErrors = new WeakMap<Page, string[]>();

test.beforeAll(async () => { await mkdir(artifacts, { recursive: true }); });
test.beforeEach(({ page }) => {
  const errors: string[] = []; pageErrors.set(page, errors);
  page.on('pageerror', error => errors.push(String(error)));
});
test.afterEach(({ page }) => { expect(pageErrors.get(page) ?? [], 'uncaught browser errors').toEqual([]); });

function fractionalProject(): ProjectDocument {
  const project = projectFixture({ name: 'Q0: дробные события и независимость просмотра', stock: 5, batch: 2 });
  const sheet = project.sheets[0]!;
  sheet.nodes.forEach(node => { node.y = 40; });
  sheet.nodes.find(node => node.kind === 'workstation')!.timeValue = .125;
  sheet.edges[0]!.timeValue = .125;
  sheet.edges[1]!.timeValue = 0;
  sheet.edges[1]!.batchSize = 1;
  return project;
}

function liveFor(sheet: ProcessSheet) {
  const analysis = analyzeSheet(sheet);
  expect(analysis.isValid, analysis.errors.map(error => error.messageRu).join('; ')).toBe(true);
  const simulation = analysis.simulation;
  if (!simulation || simulation.edgeBufferHistory?.status !== 'available') throw new Error('Fixture needs a real available DES history');
  return { history: simulation.edgeBufferHistory, horizon: simulation.horizonSec };
}

async function openPlayback(page: Page) {
  await expect(panel(page)).toBeVisible();
  if (!(await panel(page).evaluate(element => (element as HTMLDetailsElement).open))) {
    await panel(page).locator(':scope > summary').click();
  }
  await expect(panel(page)).toHaveAttribute('open', '');
}

async function openTable(page: Page) {
  await openPlayback(page);
  if (!(await tableDetails(page).evaluate(element => (element as HTMLDetailsElement).open))) {
    await tableDetails(page).locator(':scope > summary').click();
  }
  await expect(tableDetails(page).getByRole('table')).toBeVisible();
}

async function closeCommands(page: Page) {
  for (const summary of await page.locator('.app-menu details[open] > summary').all()) await summary.click();
  const toggle = page.getByRole('button', { name: 'Команды', exact: true });
  if (await toggle.isVisible() && await toggle.getAttribute('aria-expanded') === 'true') await toggle.click();
}

async function setTime(page: Page, time: number) {
  await timeField(page).fill(timeText(time));
  await timeField(page).press('Enter');
  await expect(timeField(page)).toHaveValue(timeText(time));
}

async function expectSlice(page: Page, sheet: ProcessSheet, time: number, checkInput = true) {
  const { history, horizon } = liveFor(sheet);
  const states = new Map(edgeBuffersAt(history, time, horizon)!.map(state => [state.edgeId, state]));
  const expected = sheet.edges.filter(edge => states.has(edge.id)).map(edge => {
    const state = states.get(edge.id)!;
    return { id: edge.id, values: [state.receivedQty, state.readyQty, state.inTransitQty] };
  });
  await openTable(page);
  if (checkInput) await expect(timeField(page)).toHaveValue(timeText(time));
  await expect(tableDetails(page).getByRole('table')).toHaveAccessibleName(`Буферы на выбранный момент: ${timeText(time)} с`);
  await expect.poll(() => tableDetails(page).locator('tbody tr').evaluateAll(rows => rows.map(row => ({
    id: (row as HTMLElement).dataset.bufferRow,
    values: [...row.querySelectorAll('td')].map(cell => Number(cell.textContent)),
  })))).toEqual(expected);
  const ids = new Set(expected.map(row => row.id));
  for (const annotation of await page.locator('.buffer-annotation').all()) {
    const id = await annotation.getAttribute('data-buffer-edge-id');
    expect(ids.has(id!), 'only calculated edge IDs may receive annotations').toBe(true);
    const state = states.get(id!)!;
    await expect(annotation).toHaveAttribute('aria-label', new RegExp(`Перед операцией ${state.receivedQty}, готово к отправке ${state.readyQty}, в пути ${state.inTransitQty}`));
  }
  return expected;
}

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = `${artifacts}/${name}.png`;
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

async function expectHonestGeometry(page: Page, testInfo: TestInfo, name: string, total: number) {
  // Both layout effects and ResizeObserver can react after SVG/font/viewport changes.
  // Read actual browser bboxes; don't call the production placement helper as an oracle.
  await expect(async () => {
    const count = await page.locator('.buffer-annotation').count();
    await expect(panel(page).getByText(`На карте ${count} из ${total} подписей. Все значения — в таблице очередей`, { exact: true })).toBeVisible();
  }).toPass();
  const geometry = await page.locator('.process-canvas').evaluate(svg => {
    const rect = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
    };
    const viewport = rect(svg);
    const obstacles = [...svg.querySelectorAll('.diagram-node,.diagram-sticky,.kpsc-annotation,.kpsc-wip'),
      ...svg.parentElement!.querySelectorAll('.map-problem-marker,.canvas-controls')]
      .map(element => ({ name: element.getAttribute('aria-label') ?? element.getAttribute('class'), box: rect(element) }))
      .filter(item => item.box.width > 0 && item.box.height > 0);
    const labels = [...svg.querySelectorAll('.buffer-annotation')].map(element => ({
      id: element.getAttribute('data-buffer-edge-id'), box: rect(element.querySelector('rect')!),
      text: rect(element.querySelector('text')!), font: parseFloat(getComputedStyle(element.querySelector('text')!).fontSize),
    }));
    const overlap = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > .5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > .5;
    const violations: string[] = [];
    labels.forEach((label, index) => {
      if (label.box.left < viewport.left - .5 || label.box.right > viewport.right + .5
        || label.box.top < viewport.top - .5 || label.box.bottom > viewport.bottom + .5) violations.push(`${label.id}: SVG clipping`);
      if (label.text.left < label.box.left - .5 || label.text.right > label.box.right + .5
        || label.text.top < label.box.top - .5 || label.text.bottom > label.box.bottom + .5) violations.push(`${label.id}: text outside its box`);
      if (label.font < 12) violations.push(`${label.id}: text smaller than 12 CSS px`);
      obstacles.forEach(obstacle => { if (overlap(label.box, obstacle.box)) violations.push(`${label.id}: overlaps ${obstacle.name}`); });
      labels.slice(index + 1).forEach(other => { if (overlap(label.box, other.box)) violations.push(`${label.id}: overlaps ${other.id}`); });
    });
    return { viewport, labels, obstacles, violations, pageWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth };
  });
  const geometryPath = `${artifacts}/${name}-geometry.json`;
  await writeFile(geometryPath, JSON.stringify(geometry, null, 2));
  await testInfo.attach(`${name}-geometry`, { path: geometryPath, contentType: 'application/json' });
  expect(geometry.violations, `${name}: actual annotation bboxes`).toEqual([]);
  expect(geometry.pageWidth, `${name}: only the table may scroll horizontally`).toBeLessThanOrEqual(geometry.viewportWidth);
  return geometry;
}

test('Q0 reads exact 0/H, fractional and simultaneous events; local controls preserve model and selection', async ({ page }, testInfo) => {
  await guest(page);
  await importProject(page, fractionalProject());
  await chooseObject(page, 'Рабочее место 1');
  const before = await exportProject(page);
  await closeCommands(page);
  const sheet = before.sheets[0]!, { history, horizon } = liveFor(sheet);
  const events = [...new Set(history.changes.map(change => change.timeSec))].sort((a, b) => a - b);
  const fractional = events.find(time => time > 0 && !Number.isInteger(time))!;
  expect(fractional).toBeDefined();
  const coincident = events.find(time => time > 0 && history.changes.filter(change => change.timeSec === time).length > 1)!;
  expect(coincident).toBeDefined();
  const selected = await page.locator('.diagram-node.selected').getAttribute('data-entity-id');
  const transform = await page.locator('.process-canvas > g').first().getAttribute('transform');
  await expect(panel(page)).not.toHaveAttribute('open', '');
  await expect(page.locator('.buffer-annotation')).toHaveCount(0);
  await openPlayback(page);
  await expect(panel(page).getByText('Модельный прогноз · не производственный замер', { exact: true })).toBeVisible();
  await expectSlice(page, sheet, 0);
  await expect.poll(() => page.locator('.buffer-annotation').count()).toBeGreaterThan(0);
  await panel(page).getByRole('button', { name: 'Следующее время события', exact: true }).click();
  await expectSlice(page, sheet, events.find(time => time > 0)!);
  await setTime(page, fractional); await expectSlice(page, sheet, fractional);
  await expect(timeField(page)).toBeFocused();
  await setTime(page, coincident); await expectSlice(page, sheet, coincident);
  const previous = events.findLast(time => time < coincident)!;
  await panel(page).getByRole('button', { name: 'Предыдущее время события', exact: true }).click();
  await expectSlice(page, sheet, previous);
  await panel(page).getByRole('button', { name: 'В конец', exact: true }).click();
  await expectSlice(page, sheet, horizon);
  await expect(panel(page).getByRole('button', { name: 'В конец', exact: true })).toBeDisabled();
  await expect(panel(page).getByRole('button', { name: 'Следующее время события', exact: true })).toBeDisabled();
  const range = panel(page).getByRole('slider', { name: 'Выбрать время модели', exact: true });
  await range.focus(); await range.press('Home'); await expectSlice(page, sheet, 0);
  await expect(range).toBeFocused();
  await range.press('End'); await expectSlice(page, sheet, horizon);
  await range.press('ArrowLeft');
  const arrowTime = Number(await range.inputValue());
  expect(arrowTime).toBeLessThan(horizon); await expectSlice(page, sheet, arrowTime);
  await setTime(page, fractional);
  await timeField(page).fill('-'); await timeField(page).blur();
  await expect(timeField(page)).toHaveAttribute('aria-invalid', 'true');
  await expect(timeField(page)).toHaveValue('-'); await expectSlice(page, sheet, fractional, false);
  await expect(page.getByText(/Есть незавершённый ввод\. Показатели требуют/)).toHaveCount(0);
  await timeField(page).press('Escape');
  await expect(timeField(page)).toHaveValue(timeText(fractional));
  await expect(timeField(page)).toHaveAttribute('aria-invalid', 'false');
  await expect(timeField(page)).toBeFocused();
  await capture(page, testInfo, 'exact-fractional-selected');
  await panel(page).locator(':scope > summary').click();
  await expect(page.locator('.buffer-annotation')).toHaveCount(0);
  await expect(page.locator('.process-canvas > g').first()).toHaveAttribute('transform', transform!);
  await expect(page.locator('.diagram-node.selected')).toHaveAttribute('data-entity-id', selected!);
  await openPlayback(page); await expectSlice(page, sheet, fractional);
  const after = await exportProject(page);
  expect(after, 'playback must not edit any exported project metadata, sheet or manual data').toEqual(before);
});

test('Q0 pauses domain drafts and resets without stale values on hash, sheet and project changes', async ({ page }, testInfo) => {
  const project = fractionalProject(), first = project.sheets[0]!;
  const second = structuredClone(first); second.id = 'q0-second-sheet'; second.name = 'Вторая смена Q0';
  second.nodes.find(node => node.kind === 'warehouse')!.stockQty = 0;
  project.sheets.push(second);
  await guest(page); await importProject(page, project);
  await openPlayback(page); await setTime(page, .125); await expectSlice(page, first, .125);
  await chooseObject(page, 'Рабочее место 1');
  const duration = page.getByLabel('Время', { exact: true });
  await duration.fill('-1'); await duration.blur();
  await expect(panel(page).getByText('Очереди приостановлены: завершите ввод или отмените его клавишей Escape', { exact: true })).toBeVisible();
  await expect(panel(page).getByRole('slider')).toHaveCount(0);
  await expect(panel(page).getByRole('table')).toHaveCount(0);
  await expect(page.locator('.buffer-annotation')).toHaveCount(0);
  await capture(page, testInfo, 'domain-draft-paused');
  await duration.press('Escape'); await expect(duration).toHaveAttribute('aria-invalid', 'false');
  await expectSlice(page, first, .125);
  await commit(page, 'Время', '0,25'); first.nodes.find(node => node.kind === 'workstation')!.timeValue = .25;
  await expect.poll(() => panel(page).evaluate(element => (element as HTMLDetailsElement).open)).toBe(false);
  await openPlayback(page); await expectSlice(page, first, 0);
  await setTime(page, .125);
  await page.getByRole('tab', { name: second.name, exact: true }).click();
  await expect.poll(() => panel(page).evaluate(element => (element as HTMLDetailsElement).open)).toBe(false);
  await expect(page.locator('.buffer-annotation')).toHaveCount(0);
  await openPlayback(page); await expectSlice(page, second, 0);
  await page.getByRole('tab', { name: first.name, exact: true }).click();
  await openPlayback(page); await expectSlice(page, first, 0);
  const nextProject = fractionalProject(); nextProject.name = 'Другой проект Q0';
  await importProject(page, nextProject);
  await expect.poll(() => panel(page).evaluate(element => (element as HTMLDetailsElement).open)).toBe(false);
  await openPlayback(page); await expectSlice(page, nextProject.sheets[0]!, 0);
});

for (const initialWip of [false, true]) {
  test(`Q0 zero supply reads actual post-zero state with initial WIP=${initialWip}`, async ({ page }, testInfo) => {
    const project = projectFixture({ stock: 0 });
    const sheet = project.sheets[0]!;
    if (initialWip) sheet.shiftConfig.initialWipByEdge = { [sheet.edges[0]!.id]: 2, [sheet.edges[1]!.id]: 3 };
    await guest(page); await importProject(page, project);
    const expected = await expectSlice(page, sheet, 0);
    expect(expected.some(row => row.values.some(value => value > 0))).toBe(initialWip);
    await capture(page, testInfo, `zero-supply-wip-${initialWip}`);
  });
}

test('Q0 excludes ref navigation from numeric N/rows and hides unsupported input without fabricated zeros', async ({ page }, testInfo) => {
  const project = fractionalProject(), sheet = project.sheets[0]!;
  const other = structuredClone(sheet); other.id = 'q0-ref-target'; other.name = 'Лист назначения'; project.sheets.push(other);
  const operation = sheet.nodes.find(node => node.kind === 'workstation')!;
  sheet.nodes.push({ ...operation, id: 'q0-ref', title: 'Ссылка на лист назначения', kind: 'ref', refSheetId: other.id, y: 300 });
  sheet.edges.push({ ...sheet.edges[0]!, id: 'q0-nav-in', to: 'q0-ref' }, { ...sheet.edges[1]!, id: 'q0-nav-out', from: 'q0-ref' });
  await guest(page); await importProject(page, project);
  const expected = await expectSlice(page, sheet, 0);
  expect(expected).toHaveLength(2);
  await expect(panel(page).getByText('Навигационные связи не участвуют в DES.', { exact: true })).toBeVisible();
  await expect(page.locator('[data-buffer-row="q0-nav-in"],[data-buffer-row="q0-nav-out"],.buffer-annotation[data-buffer-edge-id="q0-nav-in"],.buffer-annotation[data-buffer-edge-id="q0-nav-out"]')).toHaveCount(0);
  await capture(page, testInfo, 'ref-not-des');
  await chooseObject(page, 'Склад');
  await commit(page, 'Доступно комплектов на начало смены', '');
  await openPlayback(page);
  await expect(panel(page).getByText('Очереди недоступны: завершите данные и проверьте диагностику', { exact: true })).toBeVisible();
  await expect(panel(page).getByRole('slider')).toHaveCount(0);
  await expect(panel(page).getByRole('table')).toHaveCount(0);
  await expect(page.locator('.buffer-annotation')).toHaveCount(0);
  await capture(page, testInfo, 'unsupported-no-false-zero');
});

test('Q0 remains interactive for checker while the project stays read-only', async ({ page, browser, request }, testInfo) => {
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  const project = fractionalProject(); project.name = 'Просмотр очередей проверяющим';
  const importing = page.waitForResponse(response => response.url().endsWith('/api/projects') && response.request().method() === 'POST');
  await importProject(page, project); expect((await importing).status()).toBe(201);
  const id = projectId(page);
  const invited = await request.post(`/api/teams/${session.user.team_id}/invites`, { headers, data: { role: 'checker' } });
  expect(invited.status()).toBe(201);
  const invite = await invited.json() as { invite_code: string };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ru-RU', reducedMotion: 'reduce' });
  try {
    const checker = await context.newPage(); await checker.goto(new URL('/', page.url()).href);
    await checker.getByRole('button', { name: 'По приглашению', exact: true }).click();
    await checker.getByLabel('Код приглашения', { exact: true }).fill(invite.invite_code);
    await checker.getByLabel('Логин команды', { exact: true }).fill(`q0_checker_${Date.now().toString(36)}`);
    await checker.getByLabel('Пароль', { exact: true }).fill('Q0-browser-test-password-5729');
    await checker.getByRole('button', { name: 'Присоединиться', exact: true }).click();
    await checker.getByRole('button', { name: project.name, exact: true }).click();
    await chooseObject(checker, 'Рабочее место 1');
    await expect(checker.getByLabel('Время', { exact: true })).toBeDisabled();
    const before = await request.get(`/api/projects/${id}`, { headers }); expect(before.ok()).toBe(true);
    await openPlayback(checker); await setTime(checker, .125);
    await expectSlice(checker, project.sheets[0]!, .125);
    await capture(checker, testInfo, 'checker-readonly-playback');
    const after = await request.get(`/api/projects/${id}`, { headers }); expect(after.ok()).toBe(true);
    expect(await after.json()).toEqual(await before.json());
  } finally { await context.close(); await request.delete(`/api/projects/${id}`, { headers }); }
});

function geometryProject() {
  const project = projectFixture({ name: 'Q0: геометрия ветвления', stock: 8, branching: true });
  const sheet = project.sheets[0]!;
  sheet.shiftConfig.initialWipByEdge = { [sheet.edges[0]!.id]: 0, [sheet.edges[1]!.id]: 3 };
  project.losses.push({ id: 'q0-geometry-loss', sheetId: sheet.id, nodeOrEdgeId: sheet.edges[0]!.id, nodeTitle: 'Переход со склада',
    mudaType: 'Ожидание', observation: 'Проверка разнесения подписи очереди и существующей проблемы', whys: [], rootWhyIndex: -1,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', d8Standardization: '', targetMetric: 'vpp', status: 'draft' });
  return project;
}

async function setCanvasScale(page: Page, percent: number) {
  const controls = page.locator('.canvas-controls');
  await controls.getByRole('button').nth(1).click();
  const direction = percent < 100 ? 'Уменьшить масштаб' : 'Увеличить масштаб';
  for (let step = 0; step < Math.abs(percent - 100) / 10; step++) await controls.getByRole('button', { name: direction, exact: true }).click();
  await expect(controls.getByRole('button').nth(1)).toHaveText(`${percent}%`);
}

for (const [width, height] of [[1440, 900], [768, 1024], [390, 844], [320, 844]] as const) {
  test.describe(`Q0 viewport ${width}`, () => {
  test.use({ hasTouch: width < 1100 });
  test(`Q0 geometry ${width}px: scheme/KPSC, scale20–300, actual text200 and honest table fallback`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height }); await page.emulateMedia({ reducedMotion: 'reduce' });
    const project = geometryProject(), sheet = project.sheets[0]!;
    await guest(page); await importProject(page, project); await closeCommands(page);
    await openPlayback(page);
    const rows = await expectSlice(page, sheet, 0);
    for (const [view, button] of [['scheme', 'Схема'], ['kpsc', 'КПСЦ']] as const) {
      await page.getByRole('button', { name: button, exact: true }).click();
      await expect(timeField(page)).toHaveValue('0');
      for (const scale of [20, 100, 300]) {
        await setCanvasScale(page, scale);
        const name = `${width}-${view}-scale${scale}`;
        await expectHonestGeometry(page, testInfo, name, rows.length);
        await expectSlice(page, sheet, 0); await capture(page, testInfo, name);
      }
    }
    await setCanvasScale(page, 100);
    await page.evaluate(() => {
      const fonts = [...document.querySelectorAll<HTMLElement>('body,body *')].map(element => [element, getComputedStyle(element).fontSize] as const);
      fonts.forEach(([element, size]) => { element.style.fontSize = `${parseFloat(size) * 2}px`; });
    });
    await expectHonestGeometry(page, testInfo, `${width}-kpsc-text200`, rows.length);
    await expectSlice(page, sheet, 0); await capture(page, testInfo, `${width}-kpsc-text200`);
    const controls = await panel(page).locator(':scope > summary,input,button,.buffer-playback-table > summary').evaluateAll(elements => elements.map(element => {
      const box = element.getBoundingClientRect(); return { text: element.getAttribute('aria-label') ?? element.textContent, width: box.width, height: box.height };
    }).filter(box => box.width > 0 && box.height > 0));
    expect(controls.filter(control => control.width < 43.5 || control.height < 43.5), 'Q0 control hit areas').toEqual([]);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  });
  });
}

test('Q0 mobile CSS zoom200 is a separate layout stress check, not native browser zoom', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const project = fractionalProject(); await guest(page); await importProject(page, project); await closeCommands(page);
  await openPlayback(page); const rows = await expectSlice(page, project.sheets[0]!, .0);
  await page.evaluate(async () => {
    document.body.style.zoom = '2';
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  // Preserve the full surface even if a later physical-bbox assertion fails.
  await capture(page, testInfo, '390-css-zoom200-before-assert');
  const canvasPath = `${artifacts}/390-css-zoom200-canvas.png`;
  await page.locator('.canvas-area').screenshot({ path: canvasPath });
  await testInfo.attach('390-css-zoom200-canvas', { path: canvasPath, contentType: 'image/png' });
  await expectHonestGeometry(page, testInfo, '390-css-zoom200', rows.length);
  await expectSlice(page, project.sheets[0]!, 0); await capture(page, testInfo, '390-css-zoom200');
});
