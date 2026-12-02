import { test, expect, type Locator, type Page } from '@playwright/test';
import { guest, importProject, metrics } from './helpers';

async function expectTouchTargets(page: Page, selector: string) {
  await expect(page.locator(selector).first()).toBeVisible();
  const sizes = await page.locator(selector).evaluateAll(elements => elements.filter(element => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  }).map(element => {
    const box = element.getBoundingClientRect();
    return { name: element.getAttribute('aria-label') || element.textContent, width: box.width, height: box.height };
  }));
  expect(sizes.length).toBeGreaterThan(0);
  expect(sizes.filter(size => size.width < 44 || size.height < 44)).toEqual([]);
}

async function expectDrawerFocus(panel: Locator) {
  const contained = await panel.evaluate(element => element.contains(document.activeElement)
    // Chromium can put focus at its browser chrome boundary on reverse Tab.
    // BODY is permitted only while this drawer is an actual native modal.
    || (document.activeElement === document.body && element.closest('dialog')?.matches(':modal')));
  expect(contained).toBe(true);
}

for (const width of [390, 820]) {
  test.describe(`responsive visual regressions at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 }, hasTouch: true });

    test('contains drawer keyboard navigation, restores focus and releases it on desktop', async ({ page }) => {
      await guest(page); await importProject(page);
      const invoker = page.getByRole('button', { name: 'Свойства', exact: true });
      await invoker.click();
      const inspector = page.locator('.inspector-wrap');
      const close = page.getByRole('button', { name: 'Закрыть свойства', exact: true });
      await close.focus(); await page.keyboard.press('Shift+Tab');
      await page.screenshot({ path: `/tmp/pf-responsive-${width}-drawer.png`, fullPage: true });
      await expectDrawerFocus(inspector);
      // Programmatic focus also respects native modal background exclusion.
      const backgroundFocused = await page.locator('.canvas-controls button').first().evaluate(element => {
        (element as HTMLElement).focus(); return document.activeElement === element;
      });
      expect(backgroundFocused).toBe(false);
      await expectDrawerFocus(inspector);
      await page.keyboard.press('Escape');
      await expect(invoker).toBeFocused();
      await invoker.click();
      await page.setViewportSize({ width: 1440, height: 900 });
      await expect(page.locator('dialog:modal')).toHaveCount(0);
      const fit = page.getByRole('button', { name: 'Вписать', exact: true });
      await fit.focus(); await expect(fit).toBeFocused();
      await page.setViewportSize({ width, height: 900 });
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Каталог', exact: true }).click();
      const palette = page.locator('.palette');
      await page.getByRole('button', { name: 'Закрыть каталог', exact: true }).focus();
      await page.keyboard.press('Shift+Tab');
      await expectDrawerFocus(palette);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', { name: 'Каталог', exact: true })).toBeFocused();
    });

    test('provides 44px touch targets on auth, project and editor actions', async ({ page }) => {
      await page.goto('/');
      await expectTouchTargets(page, '.auth-form button');
      await guest(page);
      await expectTouchTargets(page, '.projects-heading button');
      await importProject(page);
      await expect(page.locator('.canvas-controls button').first()).toBeVisible();
      await expectTouchTargets(page, '.canvas-controls button, .validator-strip > button, .menu-right > button, .mobile-tools button');
      await page.getByRole('button', { name: 'Команды', exact: true }).isVisible().then(async visible => {
        if (visible) await page.getByRole('button', { name: 'Команды', exact: true }).click();
      });
      await expectTouchTargets(page, '.app-menu nav > button, .menu > summary');
    });

    test('reflows doubled text without document overflow or overlapping BKIZP labels', async ({ page }) => {
      await guest(page); await importProject(page); await metrics(page);
      await page.evaluate(() => {
        const sizes = [...document.querySelectorAll<HTMLElement>('body, body *')].map(element => [element, parseFloat(getComputedStyle(element).fontSize)] as const);
        sizes.forEach(([element, size]) => { element.style.fontSize = `${size * 2}px`; });
      });
      await page.screenshot({ path: `/tmp/pf-responsive-${width}-text200.png`, fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const overlaps = await page.locator('.mx-bkizp details').evaluateAll(elements => elements.map(element => {
        const summary = element.querySelector('summary')!.getBoundingClientRect();
        const text = element.querySelector('summary span')!.getBoundingClientRect();
        return text.right > summary.right + 1;
      }));
      expect(overlaps).not.toContain(true);
      await page.getByRole('tab', { name: 'Производственный анализ и НЗП', exact: true }).click();
      await expect(page.getByRole('region', { name: 'Отметки смены: план, факт и причины' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  });
}

test('keeps metrics usable with CSS zoom 200% at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await guest(page); await importProject(page); await metrics(page);
  await page.evaluate(() => { document.body.style.zoom = '2'; });
  await page.screenshot({ path: '/tmp/pf-responsive-mobile-zoom200.png', fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('tab', { name: 'Производственный анализ и НЗП', exact: true }).click();
  await expect(page.getByLabel('Источник отметок')).toBeVisible();
});

for (const width of [320, 390]) {
  test(`keeps manual minute fields visible and stable across resize at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await guest(page); await importProject(page); await metrics(page);
    await page.getByRole('tab', { name: 'Производственный анализ и НЗП', exact: true }).click();
    const region = page.getByRole('region', { name: 'Отметки смены: план, факт и причины' });
    // Automatic and inventory tables retain their ordinary tabular layout.
    expect(await region.getByRole('table').evaluate(element => getComputedStyle(element).display)).toBe('table');
    await page.getByRole('button', { name: 'Запасы (НЗП)', exact: true }).click();
    expect(await page.getByRole('region', { name: 'Бланк НЗП' }).getByRole('table').evaluate(element => getComputedStyle(element).display)).toBe('table');
    await page.getByRole('button', { name: 'Хронометраж', exact: true }).click();
    await page.getByLabel('Источник отметок').selectOption('manual');
    const lastFact = page.getByLabel('Факт на 20 мин', { exact: true });
    await lastFact.fill('bad'); await lastFact.blur();
    await expect(lastFact).toHaveAttribute('aria-invalid', 'true');
    await page.screenshot({ path: `/tmp/pf-responsive-${width}-manual-marks.png`, fullPage: true });
    const outside = await region.locator('input, button').evaluateAll((elements, viewport) => elements.filter(element => {
      const box = element.getBoundingClientRect();
      return box.left < 0 || box.right > viewport + 1;
    }).map(element => element.getAttribute('aria-label') || element.textContent), width);
    expect(outside).toEqual([]);
    expect(await region.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await expect(region.getByRole('columnheader', { name: 'Причина' })).toHaveCount(1);
    await expect(region.getByRole('rowheader')).toHaveCount(10);
    await page.setViewportSize({ width: 820, height: 900 });
    await expect(lastFact).toHaveValue('bad');
    await page.setViewportSize({ width, height: 900 });
    await expect(lastFact).toHaveValue('bad');
    await expect(lastFact).toHaveAttribute('aria-invalid', 'true');
    await page.getByLabel('План на 2 мин', { exact: true }).focus();
    await page.keyboard.press('Tab'); await expect(page.getByLabel('Факт на 2 мин', { exact: true })).toBeFocused();
    await page.keyboard.press('Tab'); await expect(page.getByLabel('Причина на 2 мин', { exact: true })).toBeFocused();
    const firstRow = region.getByRole('row').filter({ has: page.getByLabel('Причина на 2 мин', { exact: true }) });
    await firstRow.getByRole('button', { name: 'Переналадка', exact: true }).click();
    await expect(page.getByLabel('Причина на 2 мин', { exact: true })).toHaveValue('Переналадка');
    await expect(lastFact).toHaveValue('bad');
  });
}
