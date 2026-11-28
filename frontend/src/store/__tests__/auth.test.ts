import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ApiClient } from '../../api/client';
import type { AuthSessionDto } from '../../api/dto';
import { createAuthStore } from '../useAuthStore';

const session: AuthSessionDto = { access_token: 'in-memory-only', token_type: 'bearer', expires_in: 900,
  user: { id: 'u', login: 'team_analyst', team_id: 't', team_code: 'team', team_title: 'Команда', role: 'analyst' } };
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });

describe('auth store owner lifecycle', () => {
  it('restores the HttpOnly cookie session and isolates/clears owner data on guest/logout', async () => {
    const owners: (string | null)[] = [];
    const api = new ApiClient({ fetch: async url => String(url).endsWith('/logout') ? new Response(null, { status: 204 }) : json(session) });
    const store = createAuthStore({ api, onOwnerChange: owner => { owners.push(owner); } });
    await store.getState().restoreSession();
    expect(store.getState()).toMatchObject({ status: 'authenticated', ownerKey: 'user:t:u', accessToken: 'in-memory-only' });
    store.getState().enterGuest();
    expect(store.getState()).toMatchObject({ status: 'guest', ownerKey: 'guest', accessToken: null, user: null });
    await store.getState().login('team_analyst', 'password');
    await store.getState().logout();
    expect(store.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, accessToken: null });
    expect(owners).toContain('user:t:u'); expect(owners).toContain('guest'); expect(owners.at(-1)).toBeNull();
  });

  it('removes the current owner immediately before login to another account completes', async () => {
    let finish!: (value: Response) => void;
    const api = new ApiClient({ fetch: async () => new Promise(resolve => { finish = resolve; }) });
    const owners: (string | null)[] = [];
    const store = createAuthStore({ api, onOwnerChange: owner => { owners.push(owner); } });
    api.setSession(session);
    const login = store.getState().login('next_analyst', 'password');
    expect(store.getState().ownerKey).toBeNull();
    expect(owners.at(-1)).toBeNull();
    finish(json({ ...session, user: { ...session.user, id: 'other' } }));
    await login;
    expect(store.getState().ownerKey).toBe('user:t:other');
  });

  it('does not let pending restore overwrite an explicit guest choice', async () => {
    let finish!: (value: Response) => void;
    const api = new ApiClient({ fetch: async () => new Promise(resolve => { finish = resolve; }) });
    const store = createAuthStore({ api });
    const restoring = store.getState().restoreSession();
    store.getState().enterGuest();
    finish(json(session));
    await restoring;
    expect(store.getState()).toMatchObject({ status: 'guest', ownerKey: 'guest', accessToken: null });
  });

  it('distinguishes offline restore from rejected credentials', async () => {
    const offline = createAuthStore({ api: new ApiClient({ fetch: async () => { throw new TypeError('offline'); } }) });
    await offline.getState().restoreSession();
    expect(offline.getState().error).toMatchObject({ kind: 'offline' });
    const rejected = createAuthStore({ api: new ApiClient({ fetch: async () => json({ detail: 'Неверный логин или пароль.', code: 'AUTH_INVALID_CREDENTIALS', field_errors: [] }, 401) }) });
    await expect(rejected.getState().login('team_user', 'invalid')).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(rejected.getState()).toMatchObject({ status: 'anonymous', ownerKey: null, accessToken: null });
  });
});
