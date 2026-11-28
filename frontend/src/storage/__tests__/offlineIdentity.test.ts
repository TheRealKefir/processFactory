import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it } from 'vitest';
import { openOfflineIdentityCache } from '../offlineIdentity';
import type { UserProfileDto } from '../../api/dto';

const profile: UserProfileDto = { id: 'u', login: 'team_checker', team_id: 'team', team_code: 'team',
  team_title: 'Команда', role: 'checker' };

it('persists one versioned whitelisted identity and strips all credentials before serialization', async () => {
  const name = `identity-${crypto.randomUUID()}`;
  const cache = await openOfflineIdentityCache(name);
  await cache.write({ ...profile, password: 'never-password', access_token: 'never-token',
    refresh_token: 'never-refresh', invite_code: 'never-invite', cookie: 'never-cookie' } as UserProfileDto);
  cache.close();
  const reopened = await openOfflineIdentityCache(name);
  expect(await reopened.read()).toEqual(profile);
  const copy = await reopened.read(); copy!.role = 'leader';
  expect((await reopened.read())?.role).toBe('checker');
  const db = await openDB(name);
  const serialized = JSON.stringify(await Promise.all(Array.from(db.objectStoreNames, store => db.getAll(store))));
  expect(serialized).toContain('schemaVersion');
  for (const forbidden of ['password', 'access_token', 'refresh_token', 'invite_code', 'cookie', 'never-']) {
    expect(serialized).not.toContain(forbidden);
  }
  db.close();
  await reopened.clear(); expect(await reopened.read()).toBeNull();
  reopened.close();
});

it.each([
  { schemaVersion: 99, profile },
  { schemaVersion: 1, profile: { ...profile, role: 'administrator' } },
  { schemaVersion: 1, profile: { ...profile, id: 'wrong:owner' } },
  { schemaVersion: 1, profile: { ...profile, access_token: 'credential' } },
])('rejects and removes a corrupt or unsupported identity cache record (%s)', async record => {
  const name = `identity-corrupt-${crypto.randomUUID()}`, cache = await openOfflineIdentityCache(name);
  const db = await openDB(name); await db.put('identity', record, 'current');
  expect(await cache.read()).toBeNull();
  expect(await db.getAll('identity')).toEqual([]);
  db.close(); cache.close();
});
