import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { chooseObject, exportProject, guest, importProject, projectFixture } from './helpers';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Зафиксировать проблему', exact: true });
const problems = (page: Page) => page.getByRole('region', { name: 'Проблемы объекта', exact: true });

test.use({ actionTimeout: 10_000 });

async function openProblem(page: Page, title = 'Рабочее место 1'): Promise<Locator> {
  await chooseObject(page, title);
  await page.getByRole('button', { name: /^(Зафиксировать проблему|Ещё проблема)$/ }).click();
  await expect(dialog(page).getByRole('textbox', { name: 'Наблюдение', exact: true })).toBeFocused();
  return dialog(page);
}

async function fillProblem(form: Locator, observation: string, hypothesis = ''): Promise<void> {
  await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption({ label: 'Ожидание' });
  await form.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill(observation);
  if (hypothesis) await form.getByRole('textbox', { name: 'Предполагаемая причина (необязательно)', exact: true }).fill(hypothesis);
}

async function saveProblem(form: Locator): Promise<void> {
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(form).toBeHidden();
}

async function shot(page: Page, name: string): Promise<void> {
  await mkdir('/tmp/pf-ui-audit', { recursive: true });
  await page.screenshot({ path: `/tmp/pf-ui-audit/${name}.png`, fullPage: true });
}

async function expectFormText200(form: Locator, requireError = false): Promise<void> {
  const fonts = await form.evaluate(root => {
    const elements = [root, ...root.querySelectorAll('*')].filter((element): element is HTMLElement => element instanceof HTMLElement);
    const originalSizes = elements.map(element => parseFloat(getComputedStyle(element).fontSize));
    // Snapshot every size before applying any change; inherited descendants must not compound to 4x.
    // Scope the stimulus to this form, including fixed-px controls/labels/errors, not the whole app.
    elements.forEach((element, index) => { element.style.fontSize = `${originalSizes[index]! * 2}px`; });
    return elements.map((element, index) => ({
      name: `${element.tagName.toLowerCase()}#${element.id || index}`,
      before: originalSizes[index]!, after: parseFloat(getComputedStyle(element).fontSize),
      control: /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(element.tagName),
      label: element.tagName === 'LABEL',
      error: element.classList.contains('error-text') && element.getClientRects().length > 0,
    }));
  });
  await test.info().attach('map-problem-computed-fonts-text200', { body: JSON.stringify(fonts, null, 2), contentType: 'application/json' });
  expect(fonts.filter(font => font.control).length).toBeGreaterThan(0);
  expect(fonts.filter(font => font.label).length).toBeGreaterThan(0);
  if (requireError) expect(fonts.filter(font => font.error).length).toBeGreaterThan(0);
  for (const font of fonts) expect(font.after, `${font.name}: actual text must double from ${font.before}px`).toBeCloseTo(font.before * 2, 4);
}

test.beforeEach(async ({ page }) => { await guest(page); });

for (const kind of ['node', 'group', 'edge'] as const) {
  test(`CUST-14/15 ${kind}: creates one minimal 8D draft, marker and exact journal identity through reload`, async ({ page }) => {
    const original = projectFixture({ branching: kind === 'group' });
    const sheet = original.sheets[0]!;
    if (kind === 'edge') sheet.edges.forEach((edge, index) => { edge.id = `edge${index + 1}-transport`; });
    const entity = kind === 'group' ? sheet.groups[0]! : kind === 'edge' ? sheet.edges[0]! : sheet.nodes[1]!;
    const objectTitle = kind === 'edge' ? `Связь ${entity.id.slice(0, 6)}` : 'title' in entity ? entity.title : '';
    await importProject(page, original);
    const beforeURL = page.url();
    const form = await openProblem(page, objectTitle);
    const observation = `Наблюдение ${kind}: комплект ожидает передачи.`;
    await expect(form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).locator('option')).toHaveCount(8);
    await fillProblem(form, observation, kind === 'edge' ? 'Возможно, нужна другая партия.' : '');
    await saveProblem(form);
    await expect(page).toHaveURL(beforeURL);
    await expect(page.locator('.map-problem-save-notice')).toHaveText('Сохранено в этом браузере');
    const saved = await exportProject(page);
    expect(saved.sheets).toEqual(original.sheets);
    expect(saved.losses).toHaveLength(1);
    const loss = saved.losses[0]!;
    expect(loss).toMatchObject({ sheetId: sheet.id, nodeOrEdgeId: entity.id, observation, mudaType: 'Ожидание',
      whys: kind === 'edge' ? ['Возможно, нужна другая партия.'] : [], rootWhyIndex: -1, status: 'draft', d5Action: '' });
    expect(loss.id).toMatch(/^[0-9a-f-]{36}$/);
    await page.reload();
    const marker = page.getByRole('button', { name: /^Проблема №1,/ });
    await expect(marker).toBeVisible();
    await marker.click();
    await expect(problems(page)).toContainText(observation);
    await expect(problems(page)).toBeFocused();
    const panelBounds = await problems(page).boundingBox();
    expect(panelBounds!.y).toBeGreaterThanOrEqual(0);
    expect(panelBounds!.y).toBeLessThan(page.viewportSize()!.height);
    await shot(page, `problem-${kind}-inspector-desktop`);
    await problems(page).getByRole('button', { name: /^Проблема №1 / }).click();
    await problems(page).getByRole('button', { name: 'Открыть в журнале', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue(observation);
    await page.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill(`${observation} Уточнение.`);
    await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await expect(page.getByRole('complementary', { name: 'Журнал наблюдений' })).toContainText('Уточнение.');
    const amended = await exportProject(page);
    expect(amended.losses).toHaveLength(1);
    expect(amended.losses[0]).toMatchObject({ id: loss.id, observation: `${observation} Уточнение.`, nodeOrEdgeId: entity.id });
  });
}

test('mandatory fields reject empty/whitespace, explicit Muda and first-error focus; 10000 character boundary saves', async ({ page }) => {
  await importProject(page);
  const form = await openProblem(page);
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  const observation = form.getByRole('textbox', { name: 'Наблюдение', exact: true });
  const muda = form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true });
  await expect(observation).toHaveAttribute('aria-invalid', 'true');
  await expect(muda).toHaveAttribute('aria-invalid', 'true');
  await expect(observation).toBeFocused();
  await observation.fill('   ');
  await muda.selectOption('Ожидание');
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(form).toBeVisible();
  await expect(observation).toHaveAttribute('aria-describedby', 'map-problem-observation-error');
  await observation.fill('Наблюдение без категории');
  await muda.selectOption('');
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(muda).toBeFocused();
  await muda.selectOption('Брак и переделка');
  await observation.fill('Я'.repeat(10000));
  await expect(observation).toHaveAttribute('maxlength', '10000');
  await saveProblem(form);
  expect((await exportProject(page)).losses[0]!.observation).toHaveLength(10000);
});

test('all seven Muda choices create separate UUID drafts for one object without an optional cause', async ({ page }) => {
  await importProject(page);
  const categories = ['Перепроизводство', 'Избыточные запасы', 'Излишняя транспортировка', 'Лишние движения', 'Избыточная обработка', 'Брак и переделка', 'Ожидание'];
  for (const category of categories) {
    const form = await openProblem(page);
    await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption(category);
    await form.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill(`Наблюдение: ${category}`);
    await saveProblem(form);
  }
  await expect(page.getByRole('button', { name: '7 проблемы, Рабочее место 1', exact: true })).toHaveText('×7');
  const saved = await exportProject(page);
  expect(saved.losses.map(loss => loss.mudaType)).toEqual(categories);
  expect(new Set(saved.losses.map(loss => loss.id)).size).toBe(7);
  expect(new Set(saved.losses.map(loss => loss.nodeOrEdgeId)).size).toBe(1);
  for (const loss of saved.losses) expect(loss).toMatchObject({ whys: [], rootWhyIndex: -1, status: 'draft', d5Action: '' });
});

test('save-and-leave commits one valid dirty draft before completing browser Back', async ({ page }) => {
  await importProject(page);
  const targetURL = page.url();
  await page.getByRole('button', { name: 'КПСЦ', exact: true }).click();
  const form = await openProblem(page);
  await fillProblem(form, 'Сохранить перед переходом назад');
  await page.evaluate(() => history.back());
  await expect(form.getByRole('region', { name: 'Несохранённая проблема' })).toBeVisible();
  await form.getByRole('button', { name: 'Сохранить и перейти', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page).toHaveURL(targetURL);
  await expect(page.getByRole('region', { name: 'Холст процесса', exact: true })).toBeVisible();
  const saved = await exportProject(page);
  expect(saved.losses).toHaveLength(1);
  expect(saved.losses[0]!.observation).toBe('Сохранить перед переходом назад');
});

test('dirty cancel and Escape retain input, focus stays in dialog and editor shortcuts do not mutate graph', async ({ page }) => {
  const original = projectFixture();
  await importProject(page, original);
  const form = await openProblem(page);
  await fillProblem(form, 'Не потерять эту запись');
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(form.getByRole('region', { name: 'Несохранённая проблема' })).toBeVisible();
  await expect(form.getByRole('button', { name: 'Продолжить ввод' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(form.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue('Не потерять эту запись');
  await expect(form.getByRole('textbox', { name: 'Наблюдение', exact: true })).toBeFocused();
  await form.getByRole('button', { name: 'Отмена', exact: true }).focus();
  await page.keyboard.press('Delete');
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press('Tab');
    // Native modal dialogs briefly focus browser chrome (BODY in document) at the cycle boundary.
    // The contract is that background application controls never receive focus.
    expect(await form.evaluate(element => element.contains(document.activeElement) || document.activeElement === document.body)).toBe(true);
  }
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  await shot(page, 'problem-dirty-desktop');
  await form.getByRole('button', { name: 'Сбросить и перейти', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('button', { name: 'Зафиксировать проблему', exact: true })).toBeFocused();
  const saved = await exportProject(page);
  expect(saved.losses).toEqual([]);
  expect(saved.sheets).toEqual(original.sheets);
});

test('browser Back is guarded; invalid save-and-leave stays put and discard resumes original destination', async ({ page }) => {
  await importProject(page);
  await page.getByRole('button', { name: 'КПСЦ', exact: true }).click();
  const originalURL = page.url();
  const form = await openProblem(page);
  await form.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill('Запись перед Back');
  await page.evaluate(() => history.back());
  await expect(form.getByRole('region', { name: 'Несохранённая проблема' })).toBeVisible();
  await expect(page).toHaveURL(originalURL);
  await form.getByRole('button', { name: 'Сохранить и перейти', exact: true }).click();
  await expect(form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true })).toBeFocused();
  await expect(page).toHaveURL(originalURL);
  await page.evaluate(() => history.back());
  await expect(form.getByRole('region', { name: 'Несохранённая проблема' })).toBeVisible();
  await form.getByRole('button', { name: 'Сбросить и перейти', exact: true }).click();
  await expect(form).toBeHidden();
  await expect(page.getByRole('region', { name: 'Холст процесса', exact: true })).toBeVisible();
  expect((await exportProject(page)).losses).toEqual([]);
});

test('local transaction failure preserves input and original UUID; retry creates exactly one card', async ({ page }) => {
  await importProject(page);
  // Fault injection is at the browser's durable storage boundary, not a successful server mock.
  await page.evaluate(() => {
    const nativeUUID = crypto.randomUUID.bind(crypto);
    (window as unknown as { qaIds: string[] }).qaIds = [];
    crypto.randomUUID = () => { const id = nativeUUID(); (window as unknown as { qaIds: string[] }).qaIds.push(id); return id; };
  });
  const form = await openProblem(page);
  await fillProblem(form, 'Запись переживает ошибку хранилища', 'Проверяемая гипотеза');
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      if (args[1] === 'readwrite') {
        IDBDatabase.prototype.transaction = original;
        throw new DOMException('QA: хранилище заполнено', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('QA: хранилище заполнено');
  await expect(form.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue('Запись переживает ошибку хранилища');
  await expect(form.getByRole('textbox', { name: 'Предполагаемая причина (необязательно)', exact: true })).toHaveValue('Проверяемая гипотеза');
  await shot(page, 'problem-error-desktop');
  const firstId = await page.evaluate(() => (window as unknown as { qaIds: string[] }).qaIds[0]);
  await form.getByRole('button', { name: 'Повторить', exact: true }).click();
  await expect(form).toBeHidden();
  const saved = await exportProject(page);
  expect(saved.losses).toHaveLength(1);
  expect(saved.losses[0]!.id).toBe(firstId);
});

test('pending IndexedDB transaction blocks double submit and closing; success records one card', async ({ page }) => {
  await importProject(page);
  const form = await openProblem(page);
  await fillProblem(form, 'Один двойной клик — одна карточка');
  // Hold a real write transaction open, so UI busy state is observed before persistence completes.
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('process_factory_db');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(['projects', 'outbox'], 'readwrite');
        let hold = true;
        (window as unknown as { qaRelease: () => void }).qaRelease = () => { hold = false; };
        const keepAlive = () => { if (hold) tx.objectStore('projects').get('unused').onsuccess = keepAlive; };
        tx.oncomplete = () => db.close();
        keepAlive(); resolve();
      };
    });
  });
  try {
    // Two real DOM submissions in one task expose an asynchronous-only double-submit guard.
    await form.locator('form').evaluate(element => {
      element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      element.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await expect(form).toHaveAttribute('aria-busy', 'true');
    await expect(form.getByRole('button', { name: 'Сохраняем…', exact: true })).toBeDisabled();
    await expect(form.getByRole('button', { name: 'Закрыть диалог' })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(form).toBeVisible();
    await shot(page, 'problem-busy-desktop');
  } finally {
    await page.evaluate(() => (window as unknown as { qaRelease: () => void }).qaRelease());
  }
  await expect(form).toBeHidden();
  expect((await exportProject(page)).losses).toHaveLength(1);
});

test('multiple cards aggregate hidden steps, return to their actual IDs and filter by sheet in both map modes', async ({ page }) => {
  const original = projectFixture({ branching: true });
  await importProject(page, original);
  const groupName = original.sheets[0]!.groups[0]!.title;
  const stepName = original.sheets[0]!.nodes.find(node => node.kind === 'step')!.title;
  await saveProblem(await fillAndOpen(page, groupName, 'Проблема стола'));
  await saveProblem(await fillAndOpen(page, stepName, 'Проблема скрытого шага'));
  const aggregate = page.getByRole('button', { name: `2 проблемы, ${groupName}`, exact: true });
  await expect(aggregate).toBeVisible();
  await expect(aggregate).toHaveText('×2');
  await aggregate.click();
  await expect(problems(page).locator('li')).toHaveCount(2);
  await page.getByRole('button', { name: 'КПСЦ', exact: true }).click();
  await expect(aggregate).toBeVisible();
  await page.getByRole('complementary', { name: 'Каталог элементов' }).getByRole('button', { name: 'Шаги', exact: true }).click();
  await expect(page.getByRole('button', { name: `Проблема №1, ${groupName}`, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `Проблема №2, ${stepName}`, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '+ Новый лист', exact: true }).click();
  await expect(page.locator('.map-problem-marker')).toHaveCount(0);
  const saved = await exportProject(page);
  expect(new Set(saved.losses.map(loss => loss.id)).size).toBe(2);
  expect(saved.losses.map(loss => loss.nodeOrEdgeId)).toEqual([original.sheets[0]!.groups[0]!.id, original.sheets[0]!.nodes.find(node => node.kind === 'step')!.id]);
});

test('deleted object leaves its existing card in journal and removes the misleading map marker', async ({ page }) => {
  await importProject(page);
  await saveProblem(await fillAndOpen(page, 'Рабочее место 1', 'Привязка будет удалена'));
  const before = await exportProject(page);
  page.once('dialog', prompt => prompt.accept());
  await page.getByRole('complementary', { name: 'Каталог элементов' }).getByRole('button', { name: 'Удалить выбранное', exact: true }).click();
  await expect(page.locator('.map-problem-marker')).toHaveCount(0);
  const after = await exportProject(page);
  expect(after.losses).toEqual(before.losses);
  expect(after.sheets[0]!.nodes.some(node => node.id === before.losses[0]!.nodeOrEdgeId)).toBe(false);
  await page.getByRole('navigation', { name: 'Главное меню' }).getByRole('button', { name: 'Метрики', exact: true }).click();
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  await page.getByRole('complementary', { name: 'Журнал наблюдений' }).getByRole('button', { name: /Привязка будет удалена/ }).click();
  await expect(page.getByText('Объект удалён. Карточка и анализ остаются в журнале.', { exact: true })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue('Привязка будет удалена');
});

async function fillAndOpen(page: Page, title: string, observation: string): Promise<Locator> {
  const form = await openProblem(page, title);
  await fillProblem(form, observation);
  return form;
}

test('marker hit areas stay 44px at canvas 20%–300%; mobile form and 200% text enlargement remain usable', async ({ page }) => {
  await importProject(page);
  await saveProblem(await fillAndOpen(page, 'Рабочее место 1', 'Проверка размеров маркера'));
  const marker = page.getByRole('button', { name: /^Проблема №1,/ });
  const canvas = page.getByRole('region', { name: 'Холст процесса', exact: true });
  for (let i = 0; i < 8; i++) await canvas.getByRole('button', { name: 'Уменьшить масштаб', exact: true }).click();
  await expect(canvas.getByRole('button', { name: '20%', exact: true })).toBeVisible();
  let bounds = await marker.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44); expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await shot(page, 'problem-zoom20-desktop');
  for (let i = 0; i < 28; i++) await canvas.getByRole('button', { name: 'Увеличить масштаб', exact: true }).click();
  await expect(canvas.getByRole('button', { name: '300%', exact: true })).toBeVisible();
  bounds = await marker.boundingBox();
  expect(bounds?.width).toBeGreaterThanOrEqual(44); expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await canvas.getByRole('button', { name: '300%', exact: true }).click();
  await shot(page, 'problem-marker-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  const form = await openProblem(page);
  await fillProblem(form, 'Наблюдение на мобильном экране с длинной строкой '.repeat(3), 'Это гипотеза, а не коренная причина');
  await shot(page, 'problem-form-mobile');
  const formBounds = await form.boundingBox();
  expect(formBounds!.x).toBeGreaterThanOrEqual(0);
  expect(formBounds!.x + formBounds!.width).toBeLessThanOrEqual(390);
  // Computed text enlargement is distinct from native browser-page zoom.
  await expectFormText200(form);
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).scrollIntoViewIfNeeded();
  await shot(page, 'problem-form-mobile-zoom200');
  await saveProblem(form);
  await expect(page.getByRole('button', { name: '2 проблемы, Рабочее место 1', exact: true })).toHaveText('×2');
});

test('mobile problem validation, dirty confirmation and save remain usable at 390px and 200% text enlargement', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await importProject(page);
  const form = await openProblem(page);
  const bounds = await form.boundingBox();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390);
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(form.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveAttribute('aria-invalid', 'true');
  await shot(page, 'problem-validation-mobile');
  await fillProblem(form, 'Мобильное наблюдение с длинным названием и понятной гипотезой', 'Проверить передачу комплектов по одному');
  await shot(page, 'problem-form-mobile');
  await form.getByRole('button', { name: 'Отмена', exact: true }).click();
  await shot(page, 'problem-dirty-mobile');
  await form.getByRole('button', { name: 'Продолжить ввод', exact: true }).click();
  await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption('');
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(form.locator('#map-problem-muda-error')).toBeVisible();
  await expectFormText200(form, true);
  await shot(page, 'problem-validation-mobile-text200');
  await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption('Ожидание');
  await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).scrollIntoViewIfNeeded();
  await shot(page, 'problem-form-mobile-zoom200');
  await saveProblem(form);
  await expect(page.locator('.map-problem-save-notice')).toHaveText('Сохранено в этом браузере');
});
