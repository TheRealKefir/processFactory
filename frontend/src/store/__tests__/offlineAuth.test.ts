import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../../api/client';
import type { AuthSessionDto, UserProfileDto } from '../../api/dto';
import { createEmptyProject } from '../../data/defaultConfigs';
import { type OfflineIdentityCache, openOfflineIdentityCache } from '../../storage/offlineIdentity';
import { createAuthStore } from '../useAuthStore';
import { createClientStores } from '../clientStores';

const profile = (id = 'u', role: UserProfileDto['role'] = 'checker'): UserProfileDto => ({ id, login: `${id}_user`,
  team_id: 'team', team_code: 'team', team_title: 'Команда', role });
const session = (id = 'u'): AuthSessionDto => ({ access_token: `memory-token-${id}`, token_type: 'bearer', expires_in: 900, user: profile(id) });
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const offlineApi = () => new ApiClient({ fetch: async () => { throw new TypeError('offline'); } });
const cleanups: Array<() => unknown> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });
function memoryCache(initial: UserProfileDto | null = null): OfflineIdentityCache {
  let value = structuredClone(initial);
  return { read: async () => structuredClone(value), write: async profile => { value = structuredClone(profile); },
    clear: async () => { value = null; } };
}

describe('authenticated offline owner restoration', () => {
  it('reopens saved team projects offline with the cached checker role and no API session or token', async () => {
    const databaseName = `offline-owner-${crypto.randomUUID()}`;
    const online = await createClientStores({ databaseName, api: new ApiClient({ fetch: async () => json(session()) }) });
    await online.useAuthStore.getState().login('u_user', 'secret-password');
    while (online.useProjectStore.getState().loading) await new Promise(resolve => setTimeout(resolve, 0));
    await online.useProjectStore.getState().openProject(createEmptyProject('project', 'team'));
    await online.useProjectStore.getState().renameProject('project', 'Сохранённый проект');
    online.close();
    const api = offlineApi(), reopened = await createClientStores({ databaseName, api }); cleanups.push(reopened.close);
    await reopened.useAuthStore.getState().restoreSession();
    while (reopened.useProjectStore.getState().loading) await new Promise(resolve => setTimeout(resolve, 0));
    expect(reopened.useAuthStore.getState()).toMatchObject({ status: 'offline', user: profile(), ownerKey: 'user:team:u', accessToken: null });
    expect(api.getSession()).toBeNull();
    expect(reopened.useProjectStore.getState().projects.project?.name).toBe('Сохранённый проект');
  });

  it.each([401, 403, 500, 200])('clears cached ownership when refresh is rejected or malformed (status %s)', async status => {
    const cache = memoryCache(profile());
    const api = new ApiClient({ fetch: async () => json(status === 200 ? {} : { detail: 'Сессия отклонена.', code: 'AUTH_REQUIRED', field_errors: [] }, status) });
    const owners: Array<string | null> = [];
    const store = createAuthStore({ api, identityCache: cache, onOwnerChange: owner => { owners.push(owner); } }); cleanups.push(store.dispose);
    await store.getState().restoreSession();
    expect(store.getState()).toMatchObject({ status: 'anonymous', user: null, ownerKey: null, accessToken: null });
    expect(await cache.read()).toBeNull(); expect(api.getSession()).toBeNull();
    expect(owners).not.toContain('user:team:u');
  });

  it('rejects an invalid identity from an injected cache without enabling offline ownership', async () => {
    const cache = memoryCache({ ...profile(), role: 'invalid' } as unknown as UserProfileDto);
    const store = createAuthStore({ api: offlineApi(), identityCache: cache }); cleanups.push(store.dispose);
    await store.getState().restoreSession();
    expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, user: null });
    expect(await cache.read()).toBeNull();
  });

  it('does not reuse an old cached identity after a failed explicit account switch', async () => {
    const cache = memoryCache(profile('old'));
    const store = createAuthStore({ api: offlineApi(), identityCache: cache }); cleanups.push(store.dispose);
    await store.getState().restoreSession();
    expect(store.getState().ownerKey).toBe('user:team:old');
    const signingIn = store.getState().login('new_user', 'new-password');
    expect(store.getState().ownerKey).toBeNull();
    await expect(signingIn).rejects.toMatchObject({ kind: 'offline' });
    await store.getState().restoreSession();
    expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, user: null });
    expect(await cache.read()).toBeNull();
  });

  it('serializes a delayed old identity write before logout invalidation, including offline logout', async () => {
    const writing = deferred<void>(), finishWrite = deferred<void>();
    const cache = memoryCache(); const originalWrite = cache.write;
    cache.write = async user => { writing.resolve(); await finishWrite.promise; await originalWrite(user); };
    const api = new ApiClient({ fetch: async url => {
      if (String(url).endsWith('/logout')) throw new TypeError('offline');
      return json(session());
    } });
    const store = createAuthStore({ api, identityCache: cache }); cleanups.push(store.dispose);
    const signingIn = store.getState().login('u_user', 'password');
    await writing.promise;
    const signingOut = store.getState().logout();
    const outcome = signingOut.catch((error: unknown) => error);
    expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, user: null, accessToken: null });
    finishWrite.resolve(); await signingIn;
    await expect(outcome).resolves.toMatchObject({ kind: 'offline' });
    expect(await cache.read()).toBeNull();
  });

  it('keeps the new account cached when a prior account write finishes late', async () => {
    const writing = deferred<void>(), finishWrite = deferred<void>();
    const cache = memoryCache(); const originalWrite = cache.write;
    cache.write = async user => { if (user.id === 'old') { writing.resolve(); await finishWrite.promise; } await originalWrite(user); };
    const api = new ApiClient({ fetch: async (_url, init) => json(session(JSON.parse(String(init?.body)).login === 'old_user' ? 'old' : 'new')) });
    const store = createAuthStore({ api, identityCache: cache }); cleanups.push(store.dispose);
    const oldLogin = store.getState().login('old_user', 'old-password');
    await writing.promise;
    const newLogin = store.getState().login('new_user', 'new-password');
    expect(store.getState().ownerKey).toBeNull();
    finishWrite.resolve(); await Promise.all([oldLogin, newLogin]);
    expect(store.getState()).toMatchObject({ status: 'authenticated', ownerKey: 'user:team:new', user: profile('new') });
    expect(await cache.read()).toEqual(profile('new'));
  });

  it('cannot apply a late offline cache read after choosing the isolated guest workspace', async () => {
    const reading = deferred<void>(), finishRead = deferred<UserProfileDto | null>();
    const cache = memoryCache(profile());
    cache.read = async () => { reading.resolve(); return finishRead.promise; };
    const store = createAuthStore({ api: offlineApi(), identityCache: cache }); cleanups.push(store.dispose);
    const restoring = store.getState().restoreSession(); await reading.promise;
    await store.getState().enterGuest(); finishRead.resolve(profile()); await restoring;
    expect(store.getState()).toMatchObject({ status: 'guest', ownerKey: 'guest', user: null, accessToken: null, error: null });
  });

  it('treats an external API session revocation as terminal and clears offline identity', async () => {
    const cache = memoryCache(), api = new ApiClient({ fetch: async () => json(session()) });
    const store = createAuthStore({ api, identityCache: cache }); cleanups.push(store.dispose);
    await store.getState().login('u_user', 'password');
    api.clearSession(); await store.dispose();
    expect(await cache.read()).toBeNull();
    expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, user: null });
  });

  it.each(['login', 'join', 'createTeam', 'restoreSession'] as const)(
    'honors external revocation while %s is waiting for its cached identity write', async method => {
      const writing = deferred<void>(), finishWrite = deferred<void>();
      const cache = memoryCache(), originalWrite = cache.write;
      cache.write = async user => { writing.resolve(); await finishWrite.promise; await originalWrite(user); };
      const api = new ApiClient({ fetch: async () => json(session()) });
      const store = createAuthStore({ api, identityCache: cache }); cleanups.push(store.dispose);
      const actions = {
        login: () => store.getState().login('u_user', 'password'),
        join: () => store.getState().join('invite', 'u_user', 'password'),
        createTeam: () => store.getState().createTeam('team', 'Команда', 'u_user', 'password'),
        restoreSession: () => store.getState().restoreSession(),
      };
      const authenticating = actions[method](); await writing.promise;
      api.clearSession();
      const revoked = store.getState();
      finishWrite.resolve(); await authenticating; await store.dispose();
      expect(revoked).toMatchObject({ status: 'anonymous', ownerKey: null, user: null, accessToken: null });
      expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, user: null, accessToken: null });
      expect(api.getSession()).toBeNull(); expect(await cache.read()).toBeNull();
    },
  );

  it('honors a rejected background refresh while login is waiting for its cached identity write', async () => {
    const writing = deferred<void>(), finishWrite = deferred<void>();
    const cache = memoryCache(), originalWrite = cache.write;
    cache.write = async user => { writing.resolve(); await finishWrite.promise; await originalWrite(user); };
    const api = new ApiClient({ fetch: async url => String(url).endsWith('/login') ? json(session())
      : json({ detail: 'Сессия отклонена.', code: 'AUTH_REQUIRED', field_errors: [] }, 401) });
    const store = createAuthStore({ api, identityCache: cache }); cleanups.push(store.dispose);
    const signingIn = store.getState().login('u_user', 'password'); await writing.promise;
    await expect(api.request('/projects')).rejects.toMatchObject({ kind: 'unauthorized' });
    const revoked = store.getState();
    finishWrite.resolve(); await signingIn; await store.dispose();
    expect(revoked).toMatchObject({ status: 'anonymous', ownerKey: null, user: null, accessToken: null });
    expect(api.getSession()).toBeNull(); expect(await cache.read()).toBeNull();
  });

  it('does not restore a late offline identity read after external revocation', async () => {
    const reading = deferred<void>(), finishRead = deferred<UserProfileDto | null>();
    const cache = memoryCache(profile());
    cache.read = async () => { reading.resolve(); return finishRead.promise; };
    const api = offlineApi(), store = createAuthStore({ api, identityCache: cache }); cleanups.push(store.dispose);
    const restoring = store.getState().restoreSession(); await reading.promise;
    api.clearSession(); finishRead.resolve(profile()); await restoring;
    expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, user: null, accessToken: null });
  });

  it('does not let an older pending login hide revocation of a newer accepted session', async () => {
    const finishOld = deferred<Response>();
    const api = new ApiClient({ fetch: async (_url, init) => JSON.parse(String(init?.body)).login === 'old_user'
      ? finishOld.promise : json(session('new')) });
    const cache = memoryCache(), store = createAuthStore({ api, identityCache: cache }); cleanups.push(store.dispose);
    const oldLogin = store.getState().login('old_user', 'password');
    await store.getState().login('new_user', 'password');
    api.clearSession(); finishOld.resolve(json(session('old'))); await oldLogin; await store.dispose();
    expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, user: null, accessToken: null });
    expect(api.getSession()).toBeNull(); expect(await cache.read()).toBeNull();
  });

  it('preserves the cached profile during a temporary reset before failed refresh', async () => {
    const name = `restore-cache-${crypto.randomUUID()}`, cache = await openOfflineIdentityCache(name); cleanups.push(cache.close);
    await cache.write(profile());
    const store = createAuthStore({ api: offlineApi(), identityCache: cache }); cleanups.push(store.dispose);
    await store.getState().restoreSession();
    expect(store.getState().status).toBe('offline');
    expect(await cache.read()).toEqual(profile());
  });
});
