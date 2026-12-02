import { expect, test } from '@playwright/test';
import { chooseObject, createTeam, exportProject, guest, importProject, metrics, projectFixture, projectId } from './helpers';
import { createEmptySheet } from '../src/data/defaultConfigs';
import { addElement } from '../src/features/editor/model';
import type { LossCase8D } from '../src/types/domain';

test.describe('Controlled lazy metrics return', () => {
  // Only this case bypasses SW responses, so the delayed chunk cannot be served from its cache.
  test.use({ serviceWorkers: 'block' });

test('UX-03 returns from a Yamazumi spotlight to the same metrics context', async ({ page }) => {
  await guest(page);
  const project = projectFixture();
  const sheet = project.sheets[0]!;
  const station = sheet.nodes.find(node => node.title === 'Рабочее место 1')!;
  await importProject(page, project);
  await metrics(page);
  const metricsRoute = new URLSearchParams(new URL(page.url()).hash.slice(1));
  const projectId = metricsRoute.get('project');
  const sheetId = metricsRoute.get('sheet');

  const summaryTab = page.getByRole('tab', { name: 'Инфостенд', exact: true });
  await expect(summaryTab).toHaveAttribute('aria-selected', 'true');
  const slice = page.getByRole('combobox', { name: 'Срез', exact: true });
  await slice.selectOption({ label: station.title });
  const yamazumi = page.getByRole('region', { name: 'Ямазуми: значения по рабочим местам', exact: true });
  const stationLink = yamazumi.getByRole('button', { name: station.title, exact: true });
  await page.evaluate(() => window.scrollTo(0, 480));
  await stationLink.focus();
  await expect(stationLink).toBeFocused();
  const metricsScrollY = await page.evaluate(() => window.scrollY);
  expect(metricsScrollY).toBeGreaterThan(0);
  await stationLink.press('Enter');

  await expect(page.locator('.editor-layout')).toBeVisible();
  await expect(page.locator(`[data-entity-id="${station.id}"]`)).toHaveClass(/selected/);

  const returnToMetrics = page.getByRole('button', { name: /Вернуться в .?Метрики/ });
  await expect(returnToMetrics).toBeVisible();

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
  const backRoute = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect(backRoute.get('view')).toBe('metrics');
  expect(backRoute.get('tab')).toBe('summary');
  expect(backRoute.get('project')).toBe(projectId);
  expect(backRoute.get('sheet')).toBe(sheetId);
  await expect(page.getByRole('tab', { name: 'Инфостенд', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: 'Срез', exact: true })).toHaveValue(station.id);
  await page.goForward();
  await expect(page.locator('.editor-layout')).toBeVisible();
  const forwardRoute = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect(forwardRoute.get('view')).toBe('editor');
  expect(forwardRoute.get('project')).toBe(projectId);
  expect(forwardRoute.get('sheet')).toBe(sheetId);
  await expect(page.getByRole('button', { name: /Вернуться в .?Метрики/ })).toBeVisible();
  let metricsChunkRequests = 0;
  let releaseMetricsChunk!: () => void;
  const metricsChunkGate = new Promise<void>(resolve => { releaseMetricsChunk = resolve; });
  await page.route('**/assets/MetricsView-*.js', async route => {
    metricsChunkRequests += 1;
    await metricsChunkGate;
    await route.continue();
  });
  try {
    await page.reload();
    expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();
    await expect(page.locator('.editor-layout')).toBeVisible();
    await expect(page.locator(`[data-entity-id="${station.id}"]`)).toHaveClass(/selected/);
    await expect(page.getByRole('button', { name: /Вернуться в .?Метрики/ })).toBeVisible();
    await page.goBack();
    await expect.poll(() => metricsChunkRequests).toBe(1);
    await expect(page.getByRole('status').filter({ hasText: 'Открывается раздел…' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Ямазуми: значения по рабочим местам', exact: true })).toHaveCount(0);
  } finally {
    releaseMetricsChunk();
  }
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Срез', exact: true })).toHaveValue(station.id);
  await expect(page.getByRole('region', { name: 'Ямазуми: значения по рабочим местам', exact: true })
    .getByRole('button', { name: station.title, exact: true })).toBeFocused();
  await page.goForward();
  await expect(page.locator('.editor-layout')).toBeVisible();

  const restoredReturn = page.getByRole('button', { name: /Вернуться в .?Метрики/ });
  await restoredReturn.click();

  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Инфостенд', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: 'Срез', exact: true })).toHaveValue(station.id);
  await expect(page.getByRole('region', { name: 'Ямазуми: значения по рабочим местам', exact: true })
    .getByRole('button', { name: station.title, exact: true })).toBeFocused();
  const returnedRoute = new URLSearchParams(new URL(page.url()).hash.slice(1));
  expect(returnedRoute.get('view')).toBe('metrics');
  expect(returnedRoute.get('project')).toBe(projectId);
  expect(returnedRoute.get('sheet')).toBe(sheetId);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(metricsScrollY);

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Вернуться в .?Метрики/ })).toHaveCount(0);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('view')).toBe('metrics');
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Вернуться в .?Метрики/ })).toHaveCount(0);
});
});

test('UX-03 guards a dirty map problem after Back crosses adjacent identical metrics hashes', async ({ page }) => {
  await guest(page);
  const project = projectFixture();
  const sheet = project.sheets[0]!;
  const station = sheet.nodes.find(node => node.title === 'Рабочее место 1')!;
  await importProject(page, project);
  await metrics(page);
  await page.getByRole('combobox', { name: 'Срез', exact: true }).selectOption(station.id);
  const metricsURL = page.url();

  await page.getByRole('region', { name: 'Ямазуми: значения по рабочим местам', exact: true })
    .getByRole('button', { name: station.title, exact: true }).click();
  await page.getByRole('button', { name: /Вернуться в .?Метрики/ }).click();
  await expect(page).toHaveURL(metricsURL);
  // Explicit Return replaces the spotlight entry; its predecessor has the same URL.
  await page.evaluate(() => new Promise<void>(resolve => {
    window.addEventListener('popstate', () => resolve(), { once: true });
    history.back();
  }));
  await expect(page).toHaveURL(metricsURL);
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Вернуться в .?Метрики/ })).toHaveCount(0);

  await page.getByRole('button', { name: '← К схеме', exact: true }).click();
  await expect(page.locator('.editor-layout')).toBeVisible();
  const editorURL = page.url();
  await chooseObject(page, station.title);
  await page.getByRole('button', { name: 'Зафиксировать проблему', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Зафиксировать проблему', exact: true });
  const observation = 'Черновик сохраняется после соседних одинаковых маршрутов';
  const hypothesis = 'Нужно проверить индекс истории';
  await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption('Ожидание');
  await form.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill(observation);
  await form.getByRole('textbox', { name: 'Предполагаемая причина (необязательно)', exact: true }).fill(hypothesis);

  await page.evaluate(() => history.back());
  await expect(form.getByRole('region', { name: 'Несохранённая проблема', exact: true })).toBeVisible();
  await expect(page).toHaveURL(editorURL);
  await form.getByRole('button', { name: 'Продолжить ввод', exact: true }).click();
  await expect(form.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue(observation);
  await expect(form.getByRole('textbox', { name: 'Предполагаемая причина (необязательно)', exact: true })).toHaveValue(hypothesis);
  await expect(form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true })).toHaveValue('Ожидание');

  await page.evaluate(() => history.back());
  await expect(form.getByRole('region', { name: 'Несохранённая проблема', exact: true })).toBeVisible();
  await expect(page).toHaveURL(editorURL);
  await form.getByRole('button', { name: 'Сбросить и перейти', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page).toHaveURL(metricsURL);
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Инфостенд', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: 'Срез', exact: true })).toHaveValue(station.id);
  const saved = await exportProject(page);
  expect(saved.losses).toEqual([]);
  expect(saved.sheets).toEqual(project.sheets);

  await page.goForward();
  await expect(page).toHaveURL(editorURL);
  await expect(page.locator('.editor-layout')).toBeVisible();
  await expect(form).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(metricsURL);
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд', exact: true })).toBeVisible();
});

test('UX-03 spotlights an all-sheets loss on its own sheet and returns to the original metrics card', async ({ page }) => {
  await guest(page);
  const project = projectFixture();
  const sourceSheet = project.sheets[0]!;
  const sourceStation = sourceSheet.nodes.find(node => node.title === 'Рабочее место 1')!;
  const targetSheet = createEmptySheet('spotlight-foreign-sheet', 'Другой поток');
  targetSheet.shiftConfig.timeUnitConfirmed = true;
  targetSheet.nodes[0]!.stockQty = 4;
  const target = targetSheet.nodes.find(node => node.kind === 'workstation')!;
  target.title = 'Рабочее место другого листа';
  project.sheets.push(targetSheet);
  const loss: LossCase8D = {
    id: 'spotlight-foreign-loss', sheetId: targetSheet.id, nodeOrEdgeId: target.id, nodeTitle: target.title,
    mudaType: 'Ожидание', observation: 'Карточка потери другого листа', whys: [], rootWhyIndex: -1,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft',
  };
  project.losses.push(loss);
  await importProject(page, project);
  await metrics(page);
  await page.getByRole('combobox', { name: 'Срез', exact: true }).selectOption(sourceStation.id);
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  const metricsURL = page.url();
  const journal = page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true });
  const card = journal.getByRole('button', { name: /Карточка потери другого листа/ });
  await expect(card).toHaveCount(0);
  await journal.getByRole('checkbox', { name: 'Все листы', exact: true }).check();
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue(loss.observation);
  await page.getByRole('button', { name: 'Показать на схеме', exact: true }).click();

  await expect(page.locator('.editor-layout')).toBeVisible();
  await expect(page.getByRole('tab', { name: targetSheet.name, exact: true })).toHaveAttribute('aria-selected', 'true');
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('sheet')).toBe(targetSheet.id);
  await expect(page.locator(`[data-entity-id="${target.id}"]`)).toHaveClass(/selected/);
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue(target.title);

  await page.getByRole('button', { name: /Вернуться к 8D/ }).click();
  await expect(page).toHaveURL(metricsURL);
  await expect(page.getByRole('tab', { name: sourceSheet.name, exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Потери и 8D', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('combobox', { name: 'Срез', exact: true })).toHaveValue(sourceStation.id);
  await expect(journal.getByRole('checkbox', { name: 'Все листы', exact: true })).toBeChecked();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue(loss.observation);
  await expect(page.getByRole('button', { name: 'Показать на схеме', exact: true })).toBeFocused();
});

test('UX-03 opens the selected station properties automatically on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await guest(page);
  const project = projectFixture();
  const station = project.sheets[0]!.nodes.find(node => node.title === 'Рабочее место 1')!;
  await importProject(page, project);
  await metrics(page);

  const yamazumi = page.getByRole('region', { name: 'Ямазуми: значения по рабочим местам', exact: true });
  await yamazumi.getByRole('button', { name: station.title, exact: true }).click();

  await expect(page.locator('.editor-layout')).toBeVisible();
  await expect(page.locator(`[data-entity-id="${station.id}"]`)).toHaveClass(/selected/);
  await expect(page.locator('.inspector-wrap.open')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Закрыть свойства', exact: true })).toBeVisible();
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue(station.title);
});

test('UX-03 reveals a hidden 8D step transiently and returns to the same card without changing viewLevel', async ({ page }) => {
  await guest(page);
  const project = projectFixture();
  const sheet = project.sheets[0]!;
  sheet.viewLevel = 'stations';
  const groupId = 'spotlight-step-group';
  const stepId = 'spotlight-hidden-step';
  addElement(sheet, 'group', groupId);
  addElement(sheet, 'step', stepId, groupId);
  const step = sheet.nodes.find(node => node.id === stepId)!;
  const loss: LossCase8D = {
    id: 'spotlight-step-loss', sheetId: sheet.id, nodeOrEdgeId: step.id, nodeTitle: step.title,
    mudaType: 'Ожидание', observation: 'Потеря на скрытом шаге', whys: ['Нет стандарта операции'],
    rootWhyIndex: 0, ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft',
  };
  project.losses.push(loss);
  await importProject(page, project);

  await expect(page.locator(`[data-entity-id="${step.id}"]`)).toHaveCount(0);
  await metrics(page);
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  const journal = page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true });
  await journal.getByRole('button', { name: /Потеря на скрытом шаге/ }).click();
  const originButton = page.getByRole('button', { name: 'Показать на схеме', exact: true });
  await originButton.click();

  await expect(page.locator('.editor-layout')).toBeVisible();
  await expect(page.locator(`[data-entity-id="${step.id}"]`)).toHaveClass(/selected/);
  await expect(page.locator('.inspector-wrap.open')).toBeVisible();
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue(step.title);
  const stepsMode = page.getByRole('button', { name: 'Шаги', exact: true });
  await expect(stepsMode).toHaveAttribute('aria-pressed', 'true');
  await expect(stepsMode).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'Режим детализации временный до возврата из подсветки.' }))
    .toHaveCount(0);
  await page.getByText('Формат', { exact: true }).click();
  await page.getByRole('button', { name: 'Столы ↔ Шаги', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Режим детализации временный до возврата из подсветки.' }))
    .toContainText('Режим детализации временный до возврата из подсветки.');

  await page.getByRole('button', { name: /Вернуться к 8D/ }).click();
  await expect(page.getByRole('tab', { name: 'Потери и 8D', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Показать на схеме', exact: true })).toBeFocused();
  const exported = await exportProject(page);
  expect(exported.sheets[0]!.viewLevel).toBe('stations');
});

test('UX-03 restores focus to the read-only 8D spotlight action', async ({ page, browser, request }) => {
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  const project = projectFixture({ name: 'Проверка фокуса 8D у проверяющего' });
  const sheet = project.sheets[0]!;
  const station = sheet.nodes.find(node => node.title === 'Рабочее место 1')!;
  const lossId = '97a122f6-4ab9-4ed3-bd4e-e7509d7258ac';
  project.losses.push({
    id: lossId, sheetId: sheet.id, nodeOrEdgeId: station.id, nodeTitle: station.title,
    mudaType: 'Ожидание', observation: 'Карточка для проверки возврата фокуса', whys: ['Нет стандарта'],
    rootWhyIndex: 0, ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', d8Standardization: '', targetMetric: 'vpp', status: 'draft',
  });
  const importing = page.waitForResponse(response => response.url().endsWith('/api/projects') && response.request().method() === 'POST');
  await importProject(page, project);
  const imported = await importing;
  expect(imported.status()).toBe(201);
  const importedLosses = (await imported.json()).losses as LossCase8D[];
  expect(importedLosses).toHaveLength(1);
  const importedLossId = importedLosses[0]!.id;
  expect(importedLossId).toMatch(/^[0-9a-f-]{36}$/);
  const id = projectId(page);
  const inviteResponse = await request.post(`/api/teams/${session.user.team_id}/invites`, { headers, data: { role: 'checker' } });
  expect(inviteResponse.status()).toBe(201);
  const invite = await inviteResponse.json();
  const checkerContext = await browser.newContext();
  try {
    const checker = await checkerContext.newPage();
    await checker.goto(new URL('/', page.url()).href);
    await checker.getByRole('button', { name: 'По приглашению', exact: true }).click();
    await checker.getByLabel('Код приглашения', { exact: true }).fill(invite.invite_code);
    await checker.getByLabel('Логин команды', { exact: true }).fill(`checker_${Date.now().toString(36)}`);
    await checker.getByLabel('Пароль', { exact: true }).fill('E2e-checker-password-5729');
    const joining = checker.waitForResponse(response => response.url().endsWith('/api/auth/join'));
    await checker.getByRole('button', { name: 'Присоединиться', exact: true }).click();
    expect((await joining).status()).toBe(201);
    await checker.getByRole('button', { name: project.name, exact: true }).click();
    await metrics(checker);
    await checker.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
    const journal = checker.getByRole('complementary', { name: 'Журнал наблюдений', exact: true });
    await journal.getByRole('button', { name: /Карточка для проверки возврата фокуса/ }).click();
    const returnTarget = checker.getByRole('button', { name: 'Показать выбранный объект на схеме', exact: true });
    await expect(checker.locator(`[data-spotlight-origin="loss-readonly-${importedLossId}"]`)).toHaveCount(1);
    await returnTarget.click();
    await expect(checker.getByRole('button', { name: /Вернуться к 8D/ })).toBeVisible();
    await checker.getByRole('button', { name: /Вернуться к 8D/ }).click();
    await expect(checker.getByRole('tab', { name: 'Потери и 8D', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(checker.getByRole('button', { name: 'Показать выбранный объект на схеме', exact: true })).toBeFocused();
  } finally {
    await checkerContext.close();
    await request.delete(`/api/projects/${id}`, { headers });
  }
});
