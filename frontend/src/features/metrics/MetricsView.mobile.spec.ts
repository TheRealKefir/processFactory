import { expect, test } from '@playwright/test';
import type { ProjectDocument } from '../../types/domain';
import type { MetricsViewProps } from './types';

// A bounded component-layout check. The shell and full user journey are checked
// independently; this fixture deliberately retains unknown data and diagnostics.
test('keeps original mobile metrics navigation and BKIZP compact without hiding data gates', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.evaluate(async () => {
    const reactUrl = '/node_modules/.vite/deps/react.js';
    const domUrl = '/node_modules/.vite/deps/react-dom_client.js';
    const metricsUrl = '/src/features/metrics/MetricsView.tsx';
    const defaultsUrl = '/src/data/defaultConfigs.ts';
    const engineUrl = '/src/engine/index.ts';
    const apiUrl = '/src/api/client.ts';
    const [react, dom, { MetricsView }, defaults, engine, { ApiClient }] = await Promise.all([
      import(reactUrl), import(domUrl), import(metricsUrl), import(defaultsUrl), import(engineUrl), import(apiUrl),
    ]);
    const React = react.default ?? react, ReactDOM = dom.default ?? dom;
    const project = defaults.createEmptyProject('mobile-layout', 'guest', 'Проверка компоновки') as ProjectDocument;
    const sheet = project.sheets[0]!;
    const analysis = engine.analyzeSheet(sheet);
    const props: MetricsViewProps = {
      project, sheet, analysis, analyses: { [sheet.id]: analysis }, readOnly: false, role: 'guest', online: false,
      api: new ApiClient({ fetch: async () => { throw new Error('Layout fixture stays local.'); } }),
      onEdit: async update => { update(sheet); }, onSheetChange() {}, onBack() {}, onFocus() {},
      onSaveLoss: async () => {}, onDeleteLoss: async () => {}, onAddSheet: async () => {},
      onSetBaseline: async () => {}, onSync: async () => {}, onSaveRun: async () => ({ id: 'unused' }),
    };
    document.getElementById('root')!.hidden = true;
    const host = document.createElement('div'); document.body.append(host);
    ReactDOM.createRoot(host).render(React.createElement(MetricsView, props));
  });
  const view = page.getByRole('region', { name: 'Метрики и Инфоцентр', exact: true });
  const tabs = view.getByRole('tablist');
  const bkizp = view.getByRole('region', { name: 'Стенд БКИЗП' });
  await expect(bkizp).toBeVisible();
  const geometry = await view.evaluate(element => {
    const top = element.getBoundingClientRect().top;
    const tablist = element.querySelector<HTMLElement>('.mx-tabs')!;
    const summaries = [...element.querySelectorAll<HTMLElement>('.mx-bkizp > details > summary')];
    return {
      firstDataTop: summaries[0]!.getBoundingClientRect().top - top,
      kpiTop: element.querySelector('.mx-kpis')!.getBoundingClientRect().top - top,
      tabTops: [...tablist.children].map(tab => tab.getBoundingClientRect().top),
      tabScrollsLocally: tablist.scrollWidth > tablist.clientWidth,
      indicatorTops: summaries.map(summary => summary.getBoundingClientRect().top),
      indicatorWidths: summaries.map(summary => summary.getBoundingClientRect().width),
      indicatorHeights: summaries.map(summary => summary.getBoundingClientRect().height),
      pageWidth: document.documentElement.scrollWidth,
    };
  });
  expect(geometry.firstDataTop).toBeLessThan(600);
  expect(geometry.kpiTop).toBeLessThan(720);
  expect(new Set(geometry.tabTops).size).toBe(1);
  expect(geometry.tabScrollsLocally).toBe(true);
  expect(new Set(geometry.indicatorTops).size).toBe(1);
  expect(geometry.indicatorWidths).toHaveLength(5);
  for (const width of geometry.indicatorWidths) expect(width).toBeGreaterThanOrEqual(112);
  for (const height of geometry.indicatorHeights) expect(height).toBeGreaterThanOrEqual(44);
  expect(geometry.pageWidth).toBeLessThanOrEqual(390);
  await expect(view.getByRole('checkbox', { name: /Подтверждаю: время в секундах/ })).toBeVisible();
  for (const name of ['Тест: 0 изделий (div/0)', 'Предложить оптимизацию', 'Запустить прогон приёмки']) {
    const control = view.getByRole('button', { name, exact: true });
    await expect(control).toBeVisible();
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(view.getByText('Выпуск не задан или расчёт недоступен. Неизвестное значение не заменяется нулём.')).toBeVisible();
  await expect(view.locator('.mx-calculation-state .ui-status--provisional')).toBeVisible();
  await tabs.getByRole('tab').first().focus(); await page.keyboard.press('End');
  const selected = tabs.getByRole('tab', { selected: true });
  await expect(selected).toBeFocused();
  const strip = (await tabs.boundingBox())!, active = (await selected.boundingBox())!;
  expect(active.x).toBeGreaterThanOrEqual(strip.x);
  expect(active.x + active.width).toBeLessThanOrEqual(strip.x + strip.width);
  await page.keyboard.press('Home');
  await bkizp.locator('summary').last().focus();
  const band = (await bkizp.boundingBox())!, personnel = (await bkizp.locator('summary').last().boundingBox())!;
  expect(personnel.x + personnel.width).toBeLessThanOrEqual(band.x + band.width);
  await bkizp.locator('summary').first().click();
  await expect(view.getByLabel('Несчастные случаи', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  console.log('Bounded mobile metrics geometry:', JSON.stringify(geometry));
});
