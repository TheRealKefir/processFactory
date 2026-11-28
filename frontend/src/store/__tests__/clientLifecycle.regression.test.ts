import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiClient } from '../../api/client';
import type { AuthSessionDto } from '../../api/dto';
import { createEmptyProject } from '../../data/defaultConfigs';
import { createAuthStore } from '../useAuthStore';
import { createClientStores } from '../clientStores';

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((done) => { resolve = done; }); return { promise, resolve }; }
const session = (id: string): AuthSessionDto => ({ access_token: `access-${id}-secret`, token_type: 'bearer', expires_in: 900,
  user: { id, login: `${id}_analyst`, team_id: 't', team_code: 'team', team_title: 'Команда', role: 'analyst' } });
const json = (value: unknown) => new Response(JSON.stringify(value));
const cleanups: Array<() => void> = [];
afterEach(() => { cleanups.splice(0).forEach((cleanup) => cleanup()); });

describe('independent auth/workspace lifecycle regressions', () => {
  it('late login after logout cannot restore the identity or owner', async () => {
    const login = deferred<Response>(), logout = deferred<Response>();
    const api = new ApiClient({ fetch: async (url) => String(url).endsWith('/logout') ? logout.promise : login.promise });
    const owners: Array<string | null> = [];
    const store = createAuthStore({ api, onOwnerChange: (owner) => { owners.push(owner); } });
    cleanups.push(store.dispose);
    const signingIn = store.getState().login('u_analyst', 'password-value');
    const signingOut = store.getState().logout();
    expect(store.getState()).toMatchObject({ ownerKey: null, accessToken: null, status: 'anonymous' });
    login.resolve(json(session('u'))); logout.resolve(new Response(null, { status: 204 }));
    await Promise.all([signingIn, signingOut]);
    expect(store.getState()).toMatchObject({ ownerKey: null, accessToken: null, status: 'anonymous' });
    expect(owners).not.toContain('user:t:u');
  });

  it('late workspace loading failure from a prior owner cannot replace current guest error state', async () => {
    let fail!: (error: Error) => void;
    const loading = new Promise<void>((_done, reject) => { fail = reject; });
    const api = new ApiClient({ fetch: async () => json(session('u')) });
    const store = createAuthStore({ api, onOwnerChange: (owner) => owner === 'user:t:u' ? loading : undefined });
    cleanups.push(store.dispose);
    await store.getState().login('u_analyst', 'password-value');
    store.getState().enterGuest(); fail(new Error('Old owner load failed')); await loading.catch(() => undefined);
    expect(store.getState()).toMatchObject({ status: 'guest', ownerKey: 'guest', error: null });
  });

  it('keeps passwords/invites/tokens out of all IndexedDB stores and hides data immediately on offline logout', async () => {
    const databaseName = `qa-auth-${crypto.randomUUID()}`;
    const api = new ApiClient({ fetch: async (url) => {
      if (String(url).endsWith('/logout')) throw new TypeError('offline');
      return json(session('u'));
    } });
    const stores = await createClientStores({ databaseName, api }); cleanups.push(stores.close);
    await stores.useAuthStore.getState().join('secret-invite-value', 'u_analyst', 'secret-password-value');
    await stores.useProjectStore.getState().initialize('user:t:u');
    await stores.useProjectStore.getState().openProject(createEmptyProject('p', 't'));
    await stores.useProjectStore.getState().renameProject('p', 'Локальный проект');
    const db = await openDB(databaseName);
    try {
      const all = JSON.stringify(await Promise.all(Array.from(db.objectStoreNames, (name) => db.getAll(name))));
      for (const secret of ['access-u-secret', 'secret-password-value', 'secret-invite-value']) expect(all).not.toContain(secret);
    } finally { db.close(); }
    const logout = stores.useAuthStore.getState().logout();
    expect(stores.useProjectStore.getState()).toMatchObject({ ownerKey: null, projects: {}, outbox: [] });
    await expect(logout).rejects.toMatchObject({ kind: 'offline' });
    expect(stores.useAuthStore.getState()).toMatchObject({ ownerKey: null, accessToken: null, status: 'anonymous' });
    expect((await stores.repository.loadOwner('user:t:u')).projects[0]?.name).toBe('Локальный проект');
  });
});
