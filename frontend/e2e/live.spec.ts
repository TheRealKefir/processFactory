import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { chooseObject, commit, createTeam, expectSameLosses, exportProject, importProject, metrics, projectFixture, projectId } from './helpers';
import { lossToDto, type ProjectDto } from '../src/api/dto';
import type { LossCase8D } from '../src/types/domain';

let lastTeamStart = 0;
test.beforeEach(async ({ page }) => {
  // Real auth has a shared 10/minute source-IP budget. Each isolated browser
  // performs initial restore and final reload; leave capacity for both.
  const remaining = 30_000 - (Date.now() - lastTeamStart);
  if (remaining > 0) await page.waitForTimeout(remaining);
  lastTeamStart = Date.now();
});

test('live team imports, syncs, reloads and stores a run plus acceptance audit; anonymous project access returns 401', async ({ page, request }) => {
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  await importProject(page, projectFixture({ name: 'Процесс команды' }));
  const id = projectId(page);
  try {
    await chooseObject(page, 'Рабочее место 1');
    await commit(page, 'Время', '6');
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    const saved = await request.get(`/api/projects/${id}`, { headers });
    expect(saved.status()).toBe(200);
    const document = await saved.json();
    expect(document.sheets[0].nodes.find((node: { title: string }) => node.title === 'Рабочее место 1').timeValue).toBe(6);
    await page.reload();
    await chooseObject(page, 'Рабочее место 1');
    await expect(page.getByLabel('Время', { exact: true })).toHaveValue('6');
    await metrics(page);
    await page.getByRole('button', { name: 'Запустить прогон приёмки', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Прогон приёмки', exact: true });
    await dialog.getByRole('button', { name: 'Сохранить прогон и проверить на сервере', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Сервер: критерии не выполнены', exact: true })).toBeVisible();
    const runs = await request.get(`/api/projects/${id}/runs`, { headers });
    expect(runs.status()).toBe(200);
    const runPage = await runs.json();
    expect(runPage.items).toHaveLength(1);
    const audit = await request.get(`/api/projects/${id}/acceptance-checks`, { headers });
    expect((await audit.json()).items).toHaveLength(1);
    const unauthenticated = await request.get(`/api/projects/${id}`);
    expect(unauthenticated.status()).toBe(401);
  } finally {
    const deleted = await request.delete(`/api/projects/${id}`, { headers });
    expect(deleted.status()).toBe(204);
  }
});

test('T22 keeps local edits on409 and resolves by explicitly creating a separate local sheet copy', async ({ page, request }) => {
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  await importProject(page);
  const id = projectId(page);
  try {
    const saved = await request.get(`/api/projects/${id}`, { headers });
    const remote = await saved.json();
    await page.context().setOffline(true);
    await chooseObject(page, 'Рабочее место 1');
    await commit(page, 'Время', '12');
    const updated = await request.put(`/api/projects/${id}`, { headers, data: {
      expected_version: remote.version, name: 'Серверное состояние', schema_version: remote.schema_version,
      active_sheet_id: remote.active_sheet_id, compare_baseline_sheet_id: remote.compare_baseline_sheet_id,
      sheets: remote.sheets,
    } });
    expect(updated.status()).toBe(200);
    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Конфликт версий', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Синхронизация и сохранение', exact: true });
    await dialog.getByRole('button', { name: 'Создать копию листа', exact: true }).click();
    await dialog.getByRole('button', { name: 'Подтвердить решение графа', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    const resolution = await request.get(`/api/projects/${id}`, { headers });
    const document = await resolution.json();
    expect(document.sheets).toHaveLength(2);
    expect(document.sheets[0].nodes.find((node: { title: string }) => node.title === 'Рабочее место 1').timeValue).toBe(5);
    expect(document.sheets[1].nodes.find((node: { title: string }) => node.title === 'Рабочее место 1').timeValue).toBe(12);
    expect(document.sheets[1].name).toContain('(локальная копия)');
  } finally {
    await page.context().setOffline(false);
    const deleted = await request.delete(`/api/projects/${id}`, { headers });
    expect(deleted.status()).toBe(204);
  }
});

test('CUST-14/15 checker sees the exact map problem and 8D card while UI and API reject mutations', async ({ page, browser, request }) => {
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  await importProject(page, projectFixture({ name: 'Приёмка проблемы проверяющим' }));
  const id = projectId(page);
  const checkerContext = await browser.newContext();
  try {
    await chooseObject(page, 'Рабочее место 1');
    await page.getByRole('button', { name: 'Зафиксировать проблему', exact: true }).click();
    const form = page.getByRole('dialog', { name: 'Зафиксировать проблему', exact: true });
    await form.getByRole('combobox', { name: 'Вид потери (Muda)', exact: true }).selectOption('Ожидание');
    await form.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill('Проверяющий видит исходное ожидание');
    await form.getByRole('textbox', { name: 'Предполагаемая причина (необязательно)', exact: true }).fill('Гипотеза для проверки');
    await form.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
    await expect(form).toBeHidden();
    await expect(page.getByRole('button', { name: 'Онлайн · синхронизировано', exact: true })).toBeVisible();
    const original = await exportProject(page);
    const loss = original.losses[0]!;
    const beforeAttempt = await request.get(`/api/projects/${id}`, { headers });
    const remoteBefore = await beforeAttempt.json();
    const inviteResponse = await request.post(`/api/teams/${session.user.team_id}/invites`, { headers, data: { role: 'checker' } });
    expect(inviteResponse.status()).toBe(201);
    const invite = await inviteResponse.json();
    const checker = await checkerContext.newPage();
    await checker.goto(new URL('/', page.url()).href);
    await checker.getByRole('button', { name: 'По приглашению', exact: true }).click();
    await checker.getByLabel('Код приглашения', { exact: true }).fill(invite.invite_code);
    await checker.getByLabel('Логин команды', { exact: true }).fill(`checker_${Date.now().toString(36)}`);
    await checker.getByLabel('Пароль', { exact: true }).fill('E2e-checker-password-5729');
    const joining = checker.waitForResponse(response => response.url().endsWith('/api/auth/join'));
    await checker.getByRole('button', { name: 'Присоединиться', exact: true }).click();
    const joined = await joining;
    expect(joined.status()).toBe(201);
    const checkerSession = await joined.json();
    expect(checkerSession.user.role).toBe('checker');
    await checker.getByRole('button', { name: 'Приёмка проблемы проверяющим', exact: true }).click();
    await expect(checker.getByText('Только просмотр и приёмка. Редактирование доступно другим ролям команды.', { exact: true })).toBeVisible();
    await checker.getByRole('button', { name: /^Проблема №1,/ }).click();
    const list = checker.getByRole('region', { name: 'Проблемы объекта', exact: true });
    await list.getByRole('button', { name: /^Проблема №1 / }).click();
    await expect(list).toContainText('Проверяющий видит исходное ожидание');
    await expect(list.getByRole('button', { name: /^(Зафиксировать проблему|Ещё проблема)$/ })).toHaveCount(0);
    await list.getByRole('button', { name: 'Открыть в журнале', exact: true }).click();
    await expect(checker.getByRole('textbox', { name: 'Наблюдение', exact: true })).toHaveValue(loss.observation);
    await expect(checker.getByRole('textbox', { name: 'Наблюдение', exact: true })).toBeDisabled();
    for (const name of ['+ Новое наблюдение', 'Сохранить черновик', 'Применить к этой схеме', 'Создать новый лист (эксперимент)', 'Удалить карточку']) {
      await expect(checker.getByRole('button', { name, exact: true })).toBeDisabled();
    }
    await checker.getByRole('button', { name: '2. Причина', exact: true }).click();
    await expect(checker.getByRole('textbox', { name: 'Почему 1?', exact: true })).toHaveValue('Гипотеза для проверки');
    await expect(checker.getByRole('textbox', { name: 'Почему 1?', exact: true })).toBeDisabled();
    const checkerHeaders = { Authorization: `Bearer ${checkerSession.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
    const listing = await request.get(`/api/projects/${id}/losses`, { headers: checkerHeaders });
    expect(listing.status()).toBe(200);
    const wireLoss = (await listing.json()).items[0];
    const data = { node_or_edge_id: wireLoss.node_or_edge_id, node_title: wireLoss.node_title,
      muda_type: wireLoss.muda_type, observation: 'Запрещённая правка checker', analysis: wireLoss.analysis, status: wireLoss.status };
    const create = await request.post(`/api/projects/${id}/losses`, { headers: checkerHeaders, data: { ...data, sheet_key: wireLoss.sheet_key, id: crypto.randomUUID() } });
    expect(create.status()).toBe(403);
    const update = await request.put(`/api/projects/${id}/losses/${loss.id}`, { headers: checkerHeaders, data: { ...data, expected_version: wireLoss.version } });
    expect(update.status()).toBe(403);
    const remove = await request.delete(`/api/projects/${id}/losses/${loss.id}`, { headers: checkerHeaders });
    expect(remove.status()).toBe(403);
    const after = await request.get(`/api/projects/${id}`, { headers });
    expect((await after.json()).losses).toEqual(remoteBefore.losses);
    await mkdir('/tmp/pf-ui-audit', { recursive: true });
    await checker.screenshot({ path: '/tmp/pf-ui-audit/problem-checker-desktop.png', fullPage: true });
  } finally {
    await checkerContext.close();
    expect((await request.delete(`/api/projects/${id}`, { headers })).status()).toBe(204);
  }
});

function sampleLoss(sheetId: string, nodeOrEdgeId: string, index: number): LossCase8D {
  return { id: crypto.randomUUID(), sheetId, nodeOrEdgeId, nodeTitle: 'Рабочее место 1',
    mudaType: 'Ожидание', observation: `Исходная карточка ${index}`, whys: [], rootWhyIndex: -1,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft' };
}

async function lossProject(page: Page, request: APIRequestContext, count = 1) {
  const session = await createTeam(page);
  const headers = { Authorization: `Bearer ${session.access_token}`, 'X-Requested-With': 'XMLHttpRequest' };
  const fixture = projectFixture({ name: 'Проверка конфликтов карточек' });
  const sheet = fixture.sheets[0]!;
  fixture.losses = Array.from({ length: count }, (_, index) => sampleLoss(sheet.id, sheet.nodes[1]!.id, index + 1));
  await importProject(page, fixture);
  const id = projectId(page);
  const response = await request.get(`/api/projects/${id}`, { headers });
  expect(response.status()).toBe(200);
  const remote = await response.json() as ProjectDto;
  expect(remote.losses).toHaveLength(count);
  expect((await exportProject(page)).losses).toEqual(remote.losses);
  return { id, headers, remote };
}

async function editLoss(page: Page, oldText: string, observation: string) {
  await metrics(page);
  await page.getByRole('tab', { name: 'Потери и 8D', exact: true }).click();
  await page.getByRole('complementary', { name: 'Журнал наблюдений', exact: true })
    .getByRole('button').filter({ hasText: oldText }).click();
  await page.getByRole('textbox', { name: 'Наблюдение', exact: true }).fill(observation);
  await page.getByRole('button', { name: 'Сохранить черновик', exact: true }).click();
  await expect(page.getByText('Черновик потери сохранён.', { exact: true })).toBeVisible();
}

async function serverLoss(request: APIRequestContext, id: string, headers: Record<string, string>, loss: LossCase8D, observation: string) {
  const result = await request.put(`/api/projects/${id}/losses/${loss.id}`, {
    headers, data: { ...lossToDto({ ...loss, observation }), expected_version: loss.version },
  });
  expect(result.status()).toBe(200);
  return await result.json() as { version: number };
}

const syncDialog = (page: Page) => page.getByRole('dialog', { name: 'Синхронизация и сохранение', exact: true });
const lossConflict = (page: Page, id: string) => syncDialog(page).getByRole('region', { name: `Конфликт карточки ${id}`, exact: true });
async function openConflicts(page: Page) {
  await page.getByRole('button', { name: 'Конфликт версий', exact: true }).click();
  await expect(syncDialog(page)).toBeVisible();
}
async function loadConflict(card: Locator) {
  await card.getByRole('button', { name: /^(Загрузить|Обновить) серверную карточку$/ }).click();
  await expect(card.getByRole('region', { name: 'Версия на сервере', exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Обновить серверную карточку', exact: true })).toBeEnabled();
}
async function confirmCard(card: Locator, choice: string) {
  await card.getByRole('button', { name: choice, exact: true }).click();
  await expect(card.getByRole('region', { name: 'Подтверждение решения карточки', exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Подтвердить выбор', exact: true }).click();
}
async function closeSync(page: Page) {
  await syncDialog(page).getByRole('button', { name: 'Закрыть диалог', exact: true }).click();
  await expect(syncDialog(page)).toBeHidden();
}

for (const choice of ['Принять серверную карточку', 'Заменить серверную моей']) {
  test(`OCC loss-only 409: ${choice}, durable explicit resolution and no graph replacement`, async ({ page, request }) => {
    const { id, headers, remote } = await lossProject(page, request);
    const loss = remote.losses[0]!;
    const localText = 'Мой несинхронизированный текст';
    const writes: { expected: number; observation: string }[] = [];
    page.on('request', req => {
      if (req.method() === 'PUT' && req.url().endsWith(`/losses/${loss.id}`)) {
        const body = req.postDataJSON(); writes.push({ expected: body.expected_version, observation: body.observation });
      }
    });
    try {
      await page.context().setOffline(true);
      await editLoss(page, loss.observation, localText);
      let latest = await serverLoss(request, id, headers, loss, 'Серверный независимый текст');
      await page.context().setOffline(false);
      await openConflicts(page);
      const card = lossConflict(page, loss.id);
      expect((await request.get(`/api/projects/${id}`, { headers }).then(result => result.json())).sheets).toEqual(remote.sheets);
      await expect(syncDialog(page).getByRole('region', { name: 'Конфликт графа и параметров', exact: true })).toHaveCount(0);
      await expect(syncDialog(page).getByRole('button', { name: 'Создать копию листа', exact: true })).toHaveCount(0);
      await expect(card.getByRole('region', { name: 'Версия на устройстве', exact: true })).toContainText(localText);
      await loadConflict(card);
      await expect(card.getByRole('region', { name: 'Версия на сервере', exact: true })).toContainText('Серверный независимый текст');
      if (choice === 'Заменить серверную моей') {
        // A real concurrent update after preview must invalidate the confirmation.
        latest = await serverLoss(request, id, headers, { ...loss, version: latest.version }, 'Ещё более новая серверная карточка');
        await confirmCard(card, choice);
        await expect(card.getByRole('alert')).toContainText('изменилась');
        await expect(card.getByRole('button', { name: choice, exact: true })).toBeDisabled();
        await expect(card.getByRole('region', { name: 'Версия на устройстве', exact: true })).toContainText(localText);
        await loadConflict(card);
        await expect(card.getByRole('region', { name: 'Версия на сервере', exact: true })).toContainText('Ещё более новая серверная карточка');
      } else {
        await page.setViewportSize({ width: 390, height: 844 });
      }
      await mkdir('/tmp/pf-ui-audit', { recursive: true });
      await page.screenshot({ path: `/tmp/pf-ui-audit/loss-conflict-${choice === 'Заменить серверную моей' ? 'desktop' : 'mobile'}.png`, fullPage: true });
      await confirmCard(card, choice);
      await expect(card).toHaveCount(0);
      await syncDialog(page).getByRole('button', { name: 'Синхронизировать сейчас', exact: true }).click();
      await expect(syncDialog(page).getByText('Операций в очереди этого проекта: 0.', { exact: true })).toBeVisible();
      await closeSync(page);
      const saved = await request.get(`/api/projects/${id}`, { headers });
      const document = await saved.json() as ProjectDto;
      expect(document.sheets).toEqual(remote.sheets);
      const expectedText = choice === 'Заменить серверную моей' ? localText : 'Серверный независимый текст';
      expect(document.losses).toHaveLength(1);
      expect(document.losses[0]).toMatchObject({ id: loss.id, observation: expectedText,
        version: choice === 'Заменить серверную моей' ? latest.version + 1 : latest.version });
      if (choice === 'Заменить серверную моей') expect(writes.at(-1)).toEqual({ expected: latest.version, observation: localText });
      else expect(writes).toHaveLength(1); // The original stale PUT only; accepting never writes the card.
    } finally {
      await page.context().setOffline(false);
      expect((await request.delete(`/api/projects/${id}`, { headers })).status()).toBe(204);
    }
  });
}

for (const choice of ['Принять удаление', 'Восстановить мою карточку']) {
  test(`OCC real server deletion: ${choice} keeps UUID and requires successful project preview`, async ({ page, request }) => {
    const { id, headers, remote } = await lossProject(page, request);
    const loss = remote.losses[0]!;
    const localText = 'Сохранить мой текст после серверного удаления';
    try {
      await page.context().setOffline(true);
      await editLoss(page, loss.observation, localText);
      expect((await request.delete(`/api/projects/${id}/losses/${loss.id}`, { headers })).status()).toBe(204);
      const failedSave = page.waitForResponse(response => response.url().endsWith(`/losses/${loss.id}`) && response.request().method() === 'PUT');
      await page.context().setOffline(false);
      expect((await failedSave).status()).toBe(404);
      await openConflicts(page);
      const card = lossConflict(page, loss.id);
      await expect(card.getByRole('button', { name: choice, exact: true })).toHaveCount(0);
      await loadConflict(card);
      await expect(card.getByRole('region', { name: 'Версия на сервере', exact: true })).toContainText('Карточка отсутствует в доступном серверном проекте.');
      const recreating = choice === 'Восстановить мою карточку' ? page.waitForRequest(req => req.url().endsWith(`/api/projects/${id}/losses`) && req.method() === 'POST') : null;
      await confirmCard(card, choice);
      await expect(card).toHaveCount(0);
      await syncDialog(page).getByRole('button', { name: 'Синхронизировать сейчас', exact: true }).click();
      await expect(syncDialog(page).getByText('Операций в очереди этого проекта: 0.', { exact: true })).toBeVisible();
      if (recreating) {
        const body = (await recreating).postDataJSON();
        expect(body).toMatchObject({ id: loss.id, sheet_key: loss.sheetId, observation: localText });
        expect(body).not.toHaveProperty('expected_version');
      }
      await closeSync(page);
      const saved = await request.get(`/api/projects/${id}`, { headers });
      const document = await saved.json() as ProjectDto;
      expect(document.sheets).toEqual(remote.sheets);
      expect(document.losses).toHaveLength(recreating ? 1 : 0);
      if (recreating) {
        expect(document.losses[0]).toMatchObject({ id: loss.id, observation: localText, version: 1 });
        expectSameLosses((await exportProject(page)).losses, document.losses);
      } else {
        expect((await exportProject(page)).losses.map(item => item.id)).not.toContain(loss.id);
        await page.reload();
        expect((await exportProject(page)).losses.map(item => item.id)).not.toContain(loss.id);
      }
    } finally {
      await page.context().setOffline(false);
      expect((await request.delete(`/api/projects/${id}`, { headers })).status()).toBe(204);
    }
  });
}

test('OCC mixed graph and two loss conflicts: resolving one card preserves the graph and other card queue', async ({ page, request }) => {
  const { id, headers, remote } = await lossProject(page, request, 2);
  const [first, second] = remote.losses as [LossCase8D, LossCase8D];
  try {
    await page.context().setOffline(true);
    await chooseObject(page, 'Рабочее место 1');
    await commit(page, 'Время', '12');
    await editLoss(page, first.observation, 'Первая локальная');
    await editLoss(page, second.observation, 'Вторая локальная');
    const sheets = structuredClone(remote.sheets);
    sheets[0]!.nodes[1]!.timeValue = 8;
    expect((await request.put(`/api/projects/${id}`, { headers, data: {
      expected_version: remote.version, name: remote.name, schema_version: remote.schema_version,
      active_sheet_id: remote.active_sheet_id, compare_baseline_sheet_id: remote.compare_baseline_sheet_id, sheets,
    } })).status()).toBe(200);
    await serverLoss(request, id, headers, first, 'Первая серверная');
    await serverLoss(request, id, headers, second, 'Вторая серверная');
    await page.context().setOffline(false);
    await openConflicts(page);
    const graph = syncDialog(page).getByRole('region', { name: 'Конфликт графа и параметров', exact: true });
    await expect(graph).toBeVisible();
    await expect(lossConflict(page, first.id)).toBeVisible();
    await expect(lossConflict(page, second.id)).toBeVisible();
    await expect(syncDialog(page)).toContainText('Операций в очереди этого проекта: 3.');
    await loadConflict(lossConflict(page, first.id));
    await confirmCard(lossConflict(page, first.id), 'Принять серверную карточку');
    await expect(lossConflict(page, first.id)).toHaveCount(0);
    await expect(graph).toBeVisible();
    await expect(lossConflict(page, second.id)).toBeVisible();
    await expect(syncDialog(page)).toContainText('Операций в очереди этого проекта: 2.');
    await closeSync(page);
    const local = await exportProject(page);
    expect(local.sheets[0]!.nodes[1]!.timeValue).toBe(12);
    expect(local.losses.find(item => item.id === first.id)?.observation).toBe('Первая серверная');
    expect(local.losses.find(item => item.id === second.id)?.observation).toBe('Вторая локальная');
    await openConflicts(page);
    await loadConflict(lossConflict(page, second.id));
    await confirmCard(lossConflict(page, second.id), 'Заменить серверную моей');
    await syncDialog(page).getByRole('button', { name: 'Синхронизировать сейчас', exact: true }).click();
    await expect(syncDialog(page)).toContainText('Операций в очереди этого проекта: 1.');
    await expect(graph).toBeVisible();
    await graph.getByRole('button', { name: 'Серверная версия', exact: true }).click();
    await graph.getByRole('button', { name: 'Подтвердить решение графа', exact: true }).click();
    await expect(syncDialog(page)).toContainText('Операций в очереди этого проекта: 0.');
    await closeSync(page);
    const saved = await request.get(`/api/projects/${id}`, { headers });
    const document = await saved.json() as ProjectDto;
    expect(document.sheets).toEqual(sheets);
    expect(document.losses.find(item => item.id === first.id)).toMatchObject({ observation: 'Первая серверная', version: 2 });
    expect(document.losses.find(item => item.id === second.id)).toMatchObject({ observation: 'Вторая локальная', version: 3 });
    // The server payload above is the durable source of truth; production PWA
    // reload/reconnect is covered by T24 in offline.spec.ts.
  } finally {
    await page.context().setOffline(false);
    expect((await request.delete(`/api/projects/${id}`, { headers })).status()).toBe(204);
  }
});
