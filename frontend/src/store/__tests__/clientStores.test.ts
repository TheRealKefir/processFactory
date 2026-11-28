import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { ApiClient } from '../../api/client';
import { createClientStores } from '../clientStores';
import { createEmptyProject } from '../../data/defaultConfigs';

it('composes memory-only auth and durable projects with immediate logout isolation', async () => {
  const databaseName = `compose-${crypto.randomUUID()}`;
  const api = new ApiClient({ fetch: async url => String(url).endsWith('/logout') ? new Response(null, { status: 204 }) : new Response(JSON.stringify({ access_token: 'secret-access-value', token_type: 'bearer', expires_in: 900, user: { id: 'u', login: 'team_analyst', team_id: 't', team_code: 'team', team_title: 'Команда', role: 'analyst' } })) });
  const stores = await createClientStores({ databaseName, api });
  await stores.useAuthStore.getState().login('team_analyst', 'secret-password-value');
  while (stores.useProjectStore.getState().loading) await new Promise(resolve => setTimeout(resolve, 0));
  await stores.useProjectStore.getState().openProject(createEmptyProject('p', 't'));
  await stores.useProjectStore.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'Смена команды'; });
  const db = await openDB(databaseName);
  const records = JSON.stringify(await db.getAll('projects')) + JSON.stringify(await db.getAll('outbox'));
  expect(records).not.toContain('secret-access-value'); expect(records).not.toContain('secret-password-value');
  const loggingOut = stores.useAuthStore.getState().logout();
  expect(stores.useProjectStore.getState().projects).toEqual({});
  await loggingOut;
  expect(stores.useProjectStore.getState().ownerKey).toBeNull();
  db.close(); stores.close();
});
