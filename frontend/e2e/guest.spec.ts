import { test, expect } from '@playwright/test';
import { chooseObject, commit, fillLoss, guest, importProject, metrics, projectFixture } from './helpers';

test.beforeEach(async ({ page }) => { await guest(page); });

test('T10/T11 creates a clean project, edits explicit stock and persists a reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Новый проект', exact: true }).click();
  await page.getByLabel('Название проекта', { exact: true }).fill('Новый универсальный процесс');
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await chooseObject(page, 'Склад');
  await commit(page, 'Доступно комплектов на начало смены', '4');
  await expect(page.getByLabel('Доступно комплектов на начало смены')).toHaveValue('4');
  await page.reload();
  await chooseObject(page, 'Склад');
  await expect(page.getByLabel('Доступно комплектов на начало смены')).toHaveValue('4');
  await page.getByRole('button', { name: '+ Новый лист', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Лист 2', exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/pf-qa-editor-desktop.png', fullPage: true });
});

test('T1/T4/T8 imports a full branching document, gates takt and preserves invalid numeric input', async ({ page }) => {
  const project = projectFixture({ branching: true });
  await importProject(page, project);
  await metrics(page);
  await expect(page.getByRole('region', { name: 'Стенд БКИЗП' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Ямазуми: значения по рабочим местам' })).toContainText('Подготовка основания');
  const units = page.getByLabel(/Подтверждаю: время в секундах \(такт/);
  // The controlled input commits through IndexedDB; check/uncheck demand a synchronous DOM change.
  // Assert both eventual persisted states without hiding a failed action behind a fixed delay.
  await expect(units).toBeChecked();
  await units.click();
  await expect(units).not.toBeChecked();
  await expect(page.getByText('Подтвердите секунды для оценки такта.', { exact: true })).toBeVisible();
  await units.click();
  await expect(units).toBeChecked();
  await expect(page.getByText('Подтвердите секунды для оценки такта.', { exact: true })).toBeHidden();
  await page.screenshot({ path: '/tmp/pf-qa-metrics-desktop.png', fullPage: true });
  await page.getByRole('button', { name: '← К схеме', exact: true }).click();
  await chooseObject(page, 'Обработка втулки');
  const duration = page.getByLabel('Время', { exact: true });
  await duration.fill('-1'); await duration.blur();
  await expect(duration).toHaveValue('-1');
  await expect(duration).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(/Есть незавершённый ввод/)).toBeVisible();
});

test('T3/T17 unknown supply remains distinct from explicit zero and test-zero preserves input', async ({ page }) => {
  await importProject(page, projectFixture({ stock: null }));
  await metrics(page);
  await expect(page.getByText('Выпуск не задан или расчёт недоступен. Неизвестное значение не заменяется нулём.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '← К схеме', exact: true }).click();
  await chooseObject(page, 'Склад');
  await commit(page, 'Доступно комплектов на начало смены', '0');
  await metrics(page);
  await expect(page.getByRole('alert').filter({ hasText: 'Нулевой выпуск' })).toContainText('div/0');
  await expect(page.locator('body')).not.toContainText(/NaN|Infinity/);
});

test('T6/T17 manual incomplete, invalid draft, zero and decimal facts retain honest provenance', async ({ page }) => {
  await importProject(page);
  await metrics(page);
  await page.getByRole('tab', { name: 'Производственный анализ и НЗП', exact: true }).click();
  await page.getByLabel('Источник отметок').selectOption('manual');
  await expect(page.getByText(/Ручные данные неполны или немонотонны/)).toBeVisible();
  const terminal = page.getByLabel('Факт на 20 мин', { exact: true });
  await terminal.fill('bad'); await terminal.blur();
  await expect(terminal).toHaveValue('bad');
  await expect(terminal).toHaveAttribute('aria-invalid', 'true');
  await page.getByRole('tab', { name: 'Инфостенд', exact: true }).click();
  await page.getByRole('tab', { name: 'Производственный анализ и НЗП', exact: true }).click();
  await expect(terminal).toHaveValue('bad');
  await terminal.press('Escape');
  for (let minute = 2; minute <= 20; minute += 2) await commit(page, `Факт на ${minute} мин`, minute === 20 ? '1,5' : '0');
  await expect(page.getByText(/Ручные данные неполны или немонотонны/)).toBeHidden();
  await page.getByRole('tab', { name: 'Инфостенд', exact: true }).click();
  await expect(page.locator('.mx-kpis').getByRole('button', { name: /Выпуск годных/ })).toContainText('1,5');
  await page.getByRole('button', { name: 'Тест: 0 изделий (div/0)', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Нулевой выпуск' })).toBeVisible();
  await page.getByRole('button', { name: 'Тест: 0 изделий (div/0)', exact: true }).click();
  await expect(page.locator('.mx-kpis').getByRole('button', { name: /Выпуск годных/ })).toContainText('1,5');
});

test('T5 excludes fasteners from WIP totals in the rendered inventory', async ({ page }) => {
  const project = projectFixture();
  project.sheets[0]!.nzpItems = [
    { id: 'part', name: 'Детали', priceRub: 10, qtyStart: 0, qtyEnd: 2, isFastener: false },
    { id: 'screw', name: 'Метизы', priceRub: 100, qtyStart: 0, qtyEnd: 600, isFastener: true },
  ];
  await importProject(page, project); await metrics(page);
  await page.getByRole('tab', { name: 'Производственный анализ и НЗП', exact: true }).click();
  await page.getByRole('button', { name: 'Запасы (НЗП)', exact: true }).click();
  await expect(page.getByText('Итого: 2 шт · 20 ₽', { exact: true })).toBeVisible();
  await page.getByLabel('Показывать метизы').uncheck();
  await expect(page.getByLabel('Конец: Метизы', { exact: true })).toBeHidden();
  await expect(page.getByText('Итого: 2 шт · 20 ₽', { exact: true })).toBeVisible();
});

test('T2 previews PEI, creates a separate optimized sheet and opens comparison', async ({ page }) => {
  await importProject(page, projectFixture({ batch: 2 })); await metrics(page);
  await page.getByRole('button', { name: 'Предложить оптимизацию', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Предложить оптимизацию' });
  await expect(dialog.getByRole('region', { name: 'Предпросмотр оптимизации Было Стало' })).toContainText('ВПП первой годной единицы');
  await dialog.getByLabel('Подтверждаю технологическую выполнимость и проверку условий предложения').check();
  await dialog.getByRole('button', { name: 'Создать новый лист', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Исходный поток — улучшение', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Сравнение смен', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Сравнение смен', exact: true })).toContainText('Исходный поток');
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Исходный поток — улучшение', exact: true })).toBeVisible();
});

test('T7 carries the cause into 8D and creates an experimental sheet without retyping', async ({ page }) => {
  await importProject(page); await metrics(page); await fillLoss(page);
  await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(page.getByRole('complementary', { name: 'Журнал наблюдений' })).toContainText('Комплект ожидает полной партии');
  await page.getByRole('button', { name: 'Создать новый лист (эксперимент)', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Исходный поток — эксперимент', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Инфостенд', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Сравнение смен', exact: true })).toBeVisible();
});

test('mobile core navigation stays usable at390px and after200% text zoom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await importProject(page); await metrics(page);
  await expect(page.getByRole('tab', { name: 'Инфостенд', exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/pf-qa-metrics-mobile.png', fullPage: true });
  const originalTextSize = await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  await page.evaluate(() => { document.body.style.fontSize = `${parseFloat(getComputedStyle(document.body).fontSize) * 2}px`; });
  expect(await page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize))).toBe(originalTextSize * 2);
  await page.getByRole('tab', { name: 'Производственный анализ и НЗП', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Производственный анализ: план и факт' })).toBeVisible();
});
