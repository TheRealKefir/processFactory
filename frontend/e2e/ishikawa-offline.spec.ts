import { expect, test, type Page } from '@playwright/test';
import { createTeam, exportProject, importProject, metrics, projectFixture, projectId } from './helpers';

const whyTexts = [
  'Комплект ожидает полной партии.',
  'Передача запускается по расписанию.',
  'Сигнал о готовности приходит поздно.',
  'Рабочее место не видит очередь.',
  'Стандарт пополнения не установлен.',
];

const observation = 'Комплект ожидает передачи на следующее рабочее место.';
const initialRootText = 'Нет стандарта пополнения комплекта.';
const offlineRootText = 'Сигнал оборудования о готовности приходит поздно.';

function ishikawaField(page: Page, branch: string) {
  return page.locator('.mx-ishikawa label').filter({ hasText: branch }).getByRole('textbox');
}

async function fillFiveWhys(page: Page): Promise<void> {
  for (let index = 1; index < whyTexts.length; index += 1) {
    await page.getByRole('button', { name: '+ Ещё почему', exact: true }).click();
  }
  for (let index = 0; index < whyTexts.length; index += 1) {
    await page.getByLabel(`Почему ${index + 1}?`, { exact: true }).fill(whyTexts[index]!);
  }
}

async function setIshikawaRoot(page: Page, branch: string, text: string): Promise<void> {
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await ishikawaField(page, branch).fill(text);
  await page.getByRole('radio', { name: `Это корень: ${branch}`, exact: true }).check();
}

test('team keeps a direct 6M root and five whys across offline reload and reconnect', async ({ page, context, request }) => {
  test.setTimeout(120_000);
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  let id: string | null = null;

  try {
    await importProject(page, projectFixture({ name: 'Офлайн корень Исикавы' }));
    id = projectId(page);
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

    await metrics(page);
    await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
    await page.getByRole('combobox', { name: 'Объект схемы', exact: true }).selectOption({ label: 'Рабочее место 1' });
    await page.getByLabel('Наблюдение', { exact: true }).fill(observation);
    await page.getByRole('button', { name: 'К анализу причины', exact: true }).click();
    await fillFiveWhys(page);
    await setIshikawaRoot(page, 'Методы', initialRootText);
    await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
    await expect(page.locator('.mx-inherited')).toContainText(`${'Методы'}: ${initialRootText}`);
    await page.getByLabel('D5–D6. Одно действие на смену', { exact: true }).fill('Утвердить стандарт пополнения комплекта.');
    await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await expect(page.getByText('Черновик потери сохранён.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();

    const firstRemoteResponse = await request.get(`/api/projects/${id}`, { headers });
    expect(firstRemoteResponse.status()).toBe(200);
    const firstRemote = await firstRemoteResponse.json();
    expect(firstRemote.losses).toHaveLength(1);
    expect(firstRemote.losses[0]).toMatchObject({
      observation,
      whys: whyTexts,
      rootWhyIndex: -1,
      rootIshikawaBranch: 'Методы',
      ishikawa6M: { Методы: initialRootText },
    });

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Офлайн · локальная копия', exact: true })).toBeVisible();
    await metrics(page);
    await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
    const journal = page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true });
    await journal.getByRole('button', { name: new RegExp(observation) }).click();
    await page.getByRole('button', { name: '2. Причина', exact: true }).click();
    await setIshikawaRoot(page, 'Оборудование', offlineRootText);
    await expect(page.getByRole('radio', { name: 'Это корень: Методы', exact: true })).not.toBeChecked();
    await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
    await expect(page.locator('.mx-inherited')).toContainText(`Оборудование: ${offlineRootText}`);
    await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await expect(page.getByText('Черновик потери сохранён.', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Офлайн · локальная копия', exact: true })).toBeVisible();

    const offline = await exportProject(page);
    expect(offline.losses[0]).toMatchObject({
      whys: whyTexts,
      rootWhyIndex: -1,
      rootIshikawaBranch: 'Оборудование',
      ishikawa6M: { Методы: initialRootText, Оборудование: offlineRootText },
    });

    await page.reload();
    await expect(page.getByRole('button', { name: 'Офлайн · локальная копия', exact: true })).toBeVisible();
    await metrics(page);
    await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
    await page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true })
      .getByRole('button', { name: new RegExp(observation) }).click();
    await page.getByRole('button', { name: '2. Причина', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Исикава (6М)', exact: true })).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Это корень: Оборудование', exact: true })).toBeChecked();
    await expect(ishikawaField(page, 'Оборудование')).toHaveValue(offlineRootText);
    await page.getByRole('button', { name: '5 почему', exact: true }).click();
    for (let index = 0; index < whyTexts.length; index += 1) {
      await expect(page.locator('.mx-why').nth(index).getByRole('textbox')).toHaveValue(whyTexts[index]!);
    }
    await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
    await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
    await expect(page.locator('.mx-inherited')).toContainText(`Оборудование: ${offlineRootText}`);
    const restored = await exportProject(page);
    expect(restored.losses[0]).toMatchObject({
      whys: whyTexts,
      rootWhyIndex: -1,
      rootIshikawaBranch: 'Оборудование',
      ishikawa6M: { Методы: initialRootText, Оборудование: offlineRootText },
    });

    const refresh = page.waitForResponse(response => response.url().endsWith('/api/auth/refresh')
      && response.request().method() === 'POST' && response.status() === 200);
    await context.setOffline(false);
    await expect(refresh).resolves.toBeTruthy();
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();

    const remoteResponse = await request.get(`/api/projects/${id}`, { headers });
    expect(remoteResponse.status()).toBe(200);
    const remote = await remoteResponse.json();
    expect(remote.losses).toHaveLength(1);
    expect(remote.losses[0]).toMatchObject({
      id: offline.losses[0]!.id,
      whys: whyTexts,
      rootWhyIndex: -1,
      rootIshikawaBranch: 'Оборудование',
      ishikawa6M: { Методы: initialRootText, Оборудование: offlineRootText },
    });

    await page.reload();
    await metrics(page);
    await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
    await page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true })
      .getByRole('button', { name: new RegExp(observation) }).click();
    await page.getByRole('button', { name: '2. Причина', exact: true }).click();
    await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
    await expect(page.getByRole('radio', { name: 'Это корень: Оборудование', exact: true })).toBeChecked();
    const finalProject = await exportProject(page);
    expect(finalProject.losses[0]).toMatchObject({
      whys: whyTexts,
      rootWhyIndex: -1,
      rootIshikawaBranch: 'Оборудование',
    });
  } finally {
    await context.setOffline(false);
    if (id) {
      const deleted = await request.delete(`/api/projects/${id}`, { headers });
      expect(deleted.status()).toBe(204);
    }
  }
});

test('guest Ishikawa root survives an experimental sheet and comparison reload', async ({ page }) => {
  const project = projectFixture({ name: 'Эксперимент с корнем 6М' });
  const originalSheetId = project.sheets[0]!.id;
  const originalSheetName = project.sheets[0]!.name;
  const branchText = 'Не хватает точки заказа материалов на смену.';

  await page.goto('/');
  await page.getByRole('button', { name: 'Демо-режим без сервера (Гость)', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Проекты производства' })).toBeVisible();
  await importProject(page, project);
  await metrics(page);
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  await page.getByRole('combobox', { name: 'Объект схемы', exact: true }).selectOption({ label: 'Рабочее место 1' });
  await page.getByLabel('Наблюдение', { exact: true }).fill(observation);
  await page.getByRole('button', { name: 'К анализу причины', exact: true }).click();
  await fillFiveWhys(page);
  await setIshikawaRoot(page, 'Материалы', branchText);
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited')).toContainText(`Материалы: ${branchText}`);
  await page.getByLabel('D5–D6. Одно действие на смену', { exact: true }).fill('Добавить проверку комплекта материалов перед сменой.');
  await page.getByRole('button', { name: 'Создать новый лист (эксперимент)', exact: true }).click();

  const experimentName = `${originalSheetName} — эксперимент`;
  await expect(page.getByRole('tab', { name: experimentName, exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Инфостенд', exact: true }).click();
  const comparison = page.getByRole('region', { name: 'Сравнение смен', exact: true });
  await expect(comparison).toBeVisible();
  await expect(comparison).toContainText(originalSheetName);
  await expect(comparison).toContainText(experimentName);
  await expect(page.getByRole('combobox', { name: 'Было: базовый лист', exact: true })).toHaveValue(originalSheetId);

  const created = await exportProject(page);
  expect(created.activeSheetId).toBe(created.sheets.find(sheet => sheet.name === experimentName)?.id);
  expect(created.compareBaselineSheetId).toBe(originalSheetId);
  expect(created.losses).toHaveLength(1);
  expect(created.losses[0]).toMatchObject({
    observation,
    whys: whyTexts,
    rootWhyIndex: -1,
    rootIshikawaBranch: 'Материалы',
  });

  await page.reload();
  await expect(page.getByRole('tab', { name: experimentName, exact: true })).toBeVisible();
  await metrics(page);
  await page.getByRole('tab', { name: 'Инфостенд', exact: true }).click();
  const restoredComparison = page.getByRole('region', { name: 'Сравнение смен', exact: true });
  await expect(restoredComparison).toBeVisible();
  await expect(restoredComparison).toContainText(originalSheetName);
  await expect(restoredComparison).toContainText(experimentName);
  await expect(page.getByRole('combobox', { name: 'Было: базовый лист', exact: true })).toHaveValue(originalSheetId);

  await page.getByRole('tab', { name: originalSheetName, exact: true }).click();
  await metrics(page);
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  const journal = page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true });
  await journal.getByRole('button', { name: new RegExp(observation) }).click();
  await page.getByRole('button', { name: '2. Причина', exact: true }).click();
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Это корень: Материалы', exact: true })).toBeChecked();
  await expect(ishikawaField(page, 'Материалы')).toHaveValue(branchText);
  await page.getByRole('button', { name: '5 почему', exact: true }).click();
  for (let index = 0; index < whyTexts.length; index += 1) {
    await expect(page.locator('.mx-why').nth(index).getByRole('textbox')).toHaveValue(whyTexts[index]!);
  }
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited')).toContainText(`Материалы: ${branchText}`);
  const restored = await exportProject(page);
  expect(restored.compareBaselineSheetId).toBe(originalSheetId);
  expect(restored.losses[0]).toMatchObject({
    whys: whyTexts,
    rootWhyIndex: -1,
    rootIshikawaBranch: 'Материалы',
  });
});
