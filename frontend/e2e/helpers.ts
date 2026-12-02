import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createEmptyProject } from '../src/data/defaultConfigs';
import type { LossCase8D, ProjectDocument } from '../src/types/domain';
import type { AuthSessionDto } from '../src/api/dto';
import branchingFixture from '../src/engine/__tests__/fixtures/serial_and_branching.fixture.json' with { type: 'json' };

export async function createTeam(page: Page): Promise<AuthSessionDto> {
  const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Создать команду', exact: true }).click();
  await page.getByLabel('Код команды', { exact: true }).fill(`e2e_${suffix}`);
  await page.getByLabel('Название команды', { exact: true }).fill(`Проверка команды ${suffix}`);
  await page.getByLabel('Логин команды', { exact: true }).fill(`leader_${suffix}`);
  await page.getByLabel('Пароль', { exact: true }).fill('E2e-test-password-5729');
  const response = page.waitForResponse(result => result.url().endsWith('/api/teams') && result.request().method() === 'POST');
  await page.getByRole('button', { name: 'Зарегистрировать команду', exact: true }).click();
  const created = await response;
  expect(created.status()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Проекты производства' })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Проекты производства' })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд' })).toBeVisible();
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
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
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
