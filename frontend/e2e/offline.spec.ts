import { test, expect } from '@playwright/test';
import { chooseObject, commit, createTeam, expectSameLosses, exportProject, guest, importProject, metrics, projectId } from './helpers';

let lastTeamStart = 0;
test.beforeEach(async ({ page }) => {
  const remaining = 30_000 - (Date.now() - lastTeamStart);
  if (remaining > 0) await page.waitForTimeout(remaining);
  lastTeamStart = Date.now();
});

test('T24 production service worker restores and edits a guest project after a true offline reload', async ({ page, context }) => {
  test.skip(process.env.PF_E2E_PRODUCTION !== '1', 'Requires the built production application and real service worker; dev server is insufficient.');
  await guest(page);
  await importProject(page);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  try {
    await page.reload();
    await chooseObject(page, 'Рабочее место 1');
    await commit(page, 'Время', '7');
    await page.getByRole('button', { name: 'Зафиксировать проблему', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Зафиксировать проблему', exact: true });
    await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption('Ожидание');
    await form.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill('Проблема зафиксирована полностью без сети');
    await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await expect(form).toBeHidden();
    await expect(page.locator('.map-problem-save-notice')).toHaveText('Сохранено в этом браузере');
    const original = await exportProject(page);
    expect(original.losses).toHaveLength(1);
    await metrics(page);
    await expect(page.getByRole('heading', { name: 'Метрики и Инфостенд' })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: '← К схеме', exact: true }).click();
    await chooseObject(page, 'Рабочее место 1');
    await expect(page.getByLabel('Время', { exact: true })).toHaveValue('7');
    await expect(page.getByRole('button', { name: /^Проблема №1,/ })).toBeVisible();
    expect((await exportProject(page)).losses).toEqual(original.losses);
    await page.screenshot({ path: '/tmp/pf-qa-offline-desktop.png', fullPage: true });
  } finally {
    await context.setOffline(false);
  }
});

test('T24 team workspace survives true offline reload, preserves a new loss and reconnects with the real refresh cookie', async ({ page, context, request }) => {
  test.skip(process.env.PF_E2E_PRODUCTION !== '1', 'Requires the built production application and real service worker; dev server is insufficient.');
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  await importProject(page);
  const id = projectId(page);
  try {
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    expect((await context.cookies()).some(cookie => cookie.name === 'pf_refresh_token' && cookie.httpOnly)).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await chooseObject(page, 'Рабочее место 1');
    await expect(page.getByRole('button', { name: 'Офлайн · локальная копия', exact: true })).toBeVisible();
    await commit(page, 'Время', '11');
    await page.getByRole('button', { name: 'Зафиксировать проблему', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Зафиксировать проблему', exact: true });
    await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption('Ожидание');
    await form.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill('Командная карточка, созданная после офлайн-перезагрузки');
    await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await expect(form).toBeHidden();
    const offline = await exportProject(page);
    expect(offline.id).toBe(id);
    expect(offline.teamId).toBe(session.user.team_id);
    expect(offline.losses).toHaveLength(1);
    expect(offline.sheets[0]!.nodes[1]!.timeValue).toBe(11);
    await page.reload();
    await chooseObject(page, 'Рабочее место 1');
    await expect(page.getByLabel('Время', { exact: true })).toHaveValue('11');
    await expect(page.getByRole('button', { name: /^Проблема №1,/ })).toBeVisible();
    expect((await exportProject(page)).losses).toEqual(offline.losses);
    // The persisted identity is only the explicit allowlist, never a session token.
    const identity = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const opening = indexedDB.open('process-factory-offline-identity');
        opening.onsuccess = () => resolve(opening.result); opening.onerror = () => reject(opening.error);
      });
      try {
        return await new Promise<unknown>((resolve, reject) => {
          const reading = db.transaction('identity').objectStore('identity').get('current');
          reading.onsuccess = () => resolve(reading.result); reading.onerror = () => reject(reading.error);
        });
      } finally { db.close(); }
    });
    expect(identity).toEqual({ schemaVersion: 1, profile: session.user });
    const browserStorage = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
    expect(JSON.stringify(browserStorage)).not.toContain(session.access_token);
    await page.screenshot({ path: '/tmp/pf-qa-offline-team-desktop.png', fullPage: true });
    const refresh = page.waitForResponse(response => response.url().endsWith('/api/auth/refresh') && response.request().method() === 'POST' && response.status() === 200);
    await context.setOffline(false);
    expect((await refresh).status()).toBe(200);
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    const remote = await request.get(`/api/projects/${id}`, { headers });
    expect(remote.status()).toBe(200);
    const saved = await remote.json();
    expect(saved.sheets).toEqual(offline.sheets);
    expect(saved.losses).toHaveLength(1);
    expect(saved.losses[0]).toMatchObject({ id: offline.losses[0]!.id, observation: offline.losses[0]!.observation, version: 1 });
    await page.reload();
    await chooseObject(page, 'Рабочее место 1');
    await expect(page.getByLabel('Время', { exact: true })).toHaveValue('11');
    expectSameLosses((await exportProject(page)).losses, saved.losses);
  } finally {
    await context.setOffline(false);
    expect((await request.delete(`/api/projects/${id}`, { headers })).status()).toBe(204);
  }
});
