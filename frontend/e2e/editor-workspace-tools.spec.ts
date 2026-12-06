import { expect, test, type Page } from '@playwright/test';
import { hierarchyProject } from './hierarchy-fixtures';
import { guest, importSynthetic, nativeDocument } from './helpers';

async function openEditor(page: Page, fixture = 'fx-h') {
  await guest(page);
  await importSynthetic(page, hierarchyProject(fixture));
  await expect(page.getByRole('region', { name: 'Редактор листа', exact: true })).toBeVisible();
}

function physicalSnapshot(document: Awaited<ReturnType<typeof nativeDocument>>) {
  const sheet = document.sheets[0]!;
  return {
    groups: sheet.groups.map(({ id, x, y }) => ({ id, x, y })),
    nodes: sheet.nodes.map(({ id, x, y, kind, stationGroupId, stepNo }) => ({ id, x, y, kind, stationGroupId, stepNo })),
    edges: structuredClone(sheet.edges),
  };
}

async function renderedPositions(page: Page) {
  return page.locator('.process-canvas [data-entity-id]').evaluateAll(elements => Object.fromEntries(
    elements.map(element => [element.getAttribute('data-entity-id')!, element.getAttribute('transform')]),
  ));
}

async function assertNoDocumentOverflow(page: Page) {
  const dimensions = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(dimensions.document, 'document width should fit the mobile viewport').toBeLessThanOrEqual(dimensions.viewport);
}

test('workspace mode switch changes the rendered projection without changing source geometry or links', async ({ page }) => {
  await openEditor(page);
  const before = physicalSnapshot(await nativeDocument(page));
  const schema = await renderedPositions(page);
  expect(Object.keys(schema).length).toBeGreaterThan(1);

  await page.getByRole('button', { name: 'КПСЦ', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Карта потока создания ценности', exact: true })).toBeVisible();
  const kpsc = await renderedPositions(page);
  const sharedIds = Object.keys(schema).filter(id => id in kpsc);
  expect(sharedIds.length, 'the two projections retain shared source identities').toBeGreaterThan(0);
  expect(sharedIds.some(id => schema[id] !== kpsc[id]), 'KPSC should use its own node placement').toBe(true);

  await page.getByRole('button', { name: 'Схема', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Холст процесса', exact: true })).toBeVisible();
  expect(physicalSnapshot(await nativeDocument(page))).toEqual(before);
});

test('general Step tool requires a destination, cancellation is inert, and placement uses the next station step number', async ({ page }) => {
  await openEditor(page);
  const before = physicalSnapshot(await nativeDocument(page));
  const existingIds = new Set(before.nodes.map(node => node.id));

  // A selected output has no owning workstation, so the general rail tool must ask.
  await page.locator('.process-canvas [data-entity-id="O"]').click();
  await expect(page.locator('.process-canvas [data-entity-id="O"]')).toHaveClass(/selected/);
  const stepTool = page.getByRole('button', { name: 'Шаг', exact: true });
  await expect(stepTool).toBeVisible();
  await stepTool.click();
  const picker = page.getByRole('dialog', { name: 'Куда добавить шаг?', exact: true });
  await expect(picker).toBeVisible();
  await expect(picker.getByLabel('Рабочее место', { exact: true })).toHaveValue('');
  expect(physicalSnapshot(await nativeDocument(page))).toEqual(before);
  await picker.getByRole('button', { name: 'Отмена', exact: true }).click();
  await expect(picker).toBeHidden();
  expect(physicalSnapshot(await nativeDocument(page))).toEqual(before);

  await stepTool.click();
  const targetPicker = page.getByRole('dialog', { name: 'Куда добавить шаг?', exact: true });
  await targetPicker.getByLabel('Рабочее место', { exact: true }).selectOption('B');
  await targetPicker.getByRole('button', { name: 'Добавить шаг', exact: true }).click();
  await expect(page.locator('.editor-context-message')).toContainText('Размещение: Шаг');
  await expect(page.locator('.editor-context-message')).toContainText('Группа B');

  const canvas = page.locator('.process-canvas');
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  // A blank point at the lower-right avoids selecting an existing source entity.
  await canvas.click({ position: { x: bounds!.width - 12, y: bounds!.height - 12 } });
  await expect.poll(async () => (await nativeDocument(page)).sheets[0]!.nodes.filter(node => !existingIds.has(node.id))).toHaveLength(1);

  const after = physicalSnapshot(await nativeDocument(page));
  const created = after.nodes.find(node => !existingIds.has(node.id));
  expect(created).toMatchObject({ kind: 'step', stationGroupId: 'B', stepNo: 2 });
  expect(after.nodes.filter(node => existingIds.has(node.id))).toEqual(before.nodes);
  expect(after.groups).toEqual(before.groups);
  expect(after.edges).toEqual(before.edges);
});

test('mobile Step tool remains accessible and picker keeps the document within the viewport', async ({ browser }, info) => {
  const context = await browser.newContext({
    baseURL: info.project.use.baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'ru-RU',
  });
  const mobile = await context.newPage();
  try {
    await openEditor(mobile);
    await assertNoDocumentOverflow(mobile);
    const stepTool = mobile.getByRole('button', { name: 'Шаг', exact: true });
    await expect(stepTool).toBeVisible();
    await expect(stepTool).toBeEnabled();
    await stepTool.click();
    const picker = mobile.getByRole('dialog', { name: 'Куда добавить шаг?', exact: true });
    await expect(picker).toBeVisible();
    await assertNoDocumentOverflow(mobile);
    await picker.getByRole('button', { name: 'Отмена', exact: true }).click();
    await expect(picker).toBeHidden();
    await assertNoDocumentOverflow(mobile);
  } finally {
    await context.close();
  }
});
