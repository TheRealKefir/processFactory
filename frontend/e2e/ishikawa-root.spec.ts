import { expect, test, type Page } from '@playwright/test';
import { exportProject, guest, importProject, metrics, projectFixture } from './helpers';

const whyTexts = [
  'Комплект ожидает полной партии.',
  'Передача запускается по расписанию.',
  'Сигнал о готовности приходит поздно.',
  'Рабочее место не видит очередь.',
  'Стандарт пополнения не установлен.',
];

const observation = 'Комплект ожидает передачи на следующее рабочее место.';
const methodsRoot = 'Нет стандарта пополнения комплекта.';

function ishikawaField(page: Page, branch: string) {
  return page.locator('.mx-ishikawa label').filter({ hasText: branch }).getByRole('textbox');
}

async function openNewLoss(page: Page): Promise<void> {
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  await page.getByRole('combobox', { name: 'Объект схемы', exact: true }).selectOption({ label: 'Рабочее место 1' });
  await page.getByLabel('Наблюдение', { exact: true }).fill(observation);
  await page.getByRole('button', { name: 'К анализу причины', exact: true }).click();
}

test('T7 preserves five whys while a selected 6M branch becomes the durable D4 root', async ({ page }) => {
  await guest(page);
  await importProject(page, projectFixture());
  await metrics(page);
  await openNewLoss(page);

  for (let index = 1; index < whyTexts.length; index += 1) {
    await page.getByRole('button', { name: '+ Ещё почему', exact: true }).click();
  }
  for (let index = 0; index < whyTexts.length; index += 1) {
    await page.getByLabel(`Почему ${index + 1}?`, { exact: true }).fill(whyTexts[index]!);
  }
  await page.getByLabel('Это корень', { exact: true }).nth(2).check();
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await ishikawaField(page, 'Методы').fill(methodsRoot);

  // Typing a 6M cause is not an implicit root selection and does not replace the why root.
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited')).toContainText(whyTexts[2]!);
  await page.getByRole('button', { name: '2. Причина', exact: true }).click();
  await page.getByRole('radio', { name: 'Это корень: Методы', exact: true }).check();
  await expect(page.getByLabel('Это корень', { exact: true }).nth(2)).not.toBeChecked();
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited')).toContainText(methodsRoot);

  await page.getByLabel('D5–D6. Одно действие на смену', { exact: true }).fill('Утвердить и проверить стандарт пополнения.');
  await page.getByRole('button', { name: 'Применить к этой схеме', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Журнал наблюдений' })).toContainText(observation);

  const exported = await exportProject(page);
  const saved = exported.losses.find(loss => loss.observation === observation);
  expect(saved).toBeDefined();
  expect(saved!.whys).toEqual(whyTexts);
  expect(saved!.rootWhyIndex).toBe(-1);
  expect(saved!.rootIshikawaBranch).toBe('Методы');
  expect(saved!.ishikawa6M.Методы).toBe(methodsRoot);

  await page.reload();
  await metrics(page);
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  const journal = page.getByRole('complementary', { name: 'Журнал наблюдений' });
  await journal.getByRole('button', { name: new RegExp(observation) }).click();
  await page.getByRole('button', { name: '2. Причина', exact: true }).click();
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'Это корень: Методы', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited')).toContainText(methodsRoot);

  await page.getByRole('button', { name: '2. Причина', exact: true }).click();
  await page.getByRole('button', { name: '5 почему', exact: true }).click();
  for (let index = 0; index < whyTexts.length; index += 1) {
    await expect(page.locator('.mx-why').nth(index).getByRole('textbox')).toHaveValue(whyTexts[index]!);
  }

  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await ishikawaField(page, 'Методы').fill('Обновлённый стандарт пополнения.');
  await expect(page.getByRole('radio', { name: 'Это корень: Методы', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: '5 почему', exact: true }).click();
  for (let index = 0; index < whyTexts.length; index += 1) {
    await expect(page.locator('.mx-why').nth(index).getByRole('textbox')).toHaveValue(whyTexts[index]!);
  }
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited')).toContainText('Отметьте коренную причину на шаге 2.');
  await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  const edited = await exportProject(page);
  const changed = edited.losses.find(loss => loss.observation === observation);
  expect(changed?.whys).toEqual(whyTexts);
  expect(changed?.rootWhyIndex).toBe(-1);
  expect(changed?.rootIshikawaBranch ?? null).toBeNull();
});

test('legacy Ishikawa-prefixed why remains an ordinary why root', async ({ page }) => {
  await guest(page);
  await importProject(page, projectFixture());
  await metrics(page);
  await openNewLoss(page);

  const legacyWhy = 'Исикава (Методы): Ранее записанная причина';
  await page.getByLabel('Почему 1?', { exact: true }).fill(legacyWhy);
  await page.getByLabel('Это корень', { exact: true }).check();
  await page.getByRole('button', { name: 'Исикава (6М)', exact: true }).click();
  await ishikawaField(page, 'Методы').fill('Ранее записанная причина');

  await expect(page.getByLabel('Это корень', { exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Это корень: Методы', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: 'К действию 8D', exact: true }).click();
  await expect(page.locator('.mx-inherited')).toContainText(legacyWhy);

  await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  const exported = await exportProject(page);
  const saved = exported.losses.find(loss => loss.observation === observation);
  expect(saved?.whys).toEqual([legacyWhy]);
  expect(saved?.rootWhyIndex).toBe(0);
  expect(saved?.rootIshikawaBranch ?? null).toBeNull();
});
