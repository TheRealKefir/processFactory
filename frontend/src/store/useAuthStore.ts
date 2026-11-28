import { create } from 'zustand';
import { ApiClient, ApiError } from '../api/client';
import type { AuthSessionDto, UserProfileDto } from '../api/dto';
import { userOwnerKey, type OwnerKey } from '../storage/indexedDb';
import { validatedOfflineProfile, type OfflineIdentityCache } from '../storage/offlineIdentity';

export interface AuthState {
  status: 'anonymous' | 'loading' | 'authenticated' | 'guest' | 'offline';
  user: UserProfileDto | null;
  accessToken: string | null;
  ownerKey: OwnerKey | null;
  error: Error | null;
  login(login: string, password: string): Promise<void>;
  join(inviteCode: string, login: string, password: string): Promise<void>;
  createTeam(teamCode: string, teamTitle: string, leaderLogin: string, password: string): Promise<void>;
  restoreSession(): Promise<void>;
  logout(): Promise<void>;
  enterGuest(): Promise<void>;
}
interface AuthOptions {
  api: ApiClient;
  identityCache?: OfflineIdentityCache;
  /** Должен сразу очищать видимый workspace до начала асинхронной загрузки. */
  onOwnerChange?: (owner: OwnerKey | null) => void | Promise<void>;
}
/** Zustand без persist middleware: пароли/инвайты/токены не записываются на диск. */
export function createAuthStore({ api, onOwnerChange, identityCache }: AuthOptions) {
  let generation = 0;
  let disposed = false;
  let cleanup: () => void = () => {};
  let drainCache = () => Promise.resolve();
  const store = create<AuthState>()((set, get) => {
    const changeOwner = (owner: OwnerKey | null) => {
      if (get().ownerKey === owner) return;
      set({ ownerKey: owner });
      const epoch = generation;
      try {
        const pending = onOwnerChange?.(owner);
        if (pending) void pending.catch(error => {
          if (!disposed && generation === epoch) set({ error: error instanceof Error ? error : new Error('Не удалось открыть данные владельца.') });
        });
      } catch (error) { set({ error: error instanceof Error ? error : new Error('Не удалось открыть данные владельца.') }); }
    };
    let ownApiReset = 0;
    // Auth/logout clear synchronously before their first await. Later null
    // publications must revoke ownership, including during pending cache I/O.
    const startApiAction = <T,>(action: () => T): T => {
      ownApiReset++;
      try { return action(); } finally { ownApiReset--; }
    };
    let cacheFlight: Promise<void> = Promise.resolve();
    const cacheTask = (action: () => Promise<void>) => {
      const pending = cacheFlight.then(action);
      cacheFlight = pending.catch(() => undefined);
      return pending;
    };
    drainCache = () => cacheFlight;
    const clearIdentity = () => cacheTask(async () => { await identityCache?.clear(); });
    const resetApi = () => startApiAction(() => api.clearSession());
    const anonymous = () => {
      set({ status: 'anonymous', accessToken: null, user: null }); changeOwner(null);
    };
    const applySession = (session: AuthSessionDto | null) => {
      if (disposed) return;
      if (!session) {
        if (ownApiReset) return;
        generation++; anonymous(); void clearIdentity(); return;
      }
      const profile = validatedOfflineProfile(session.user);
      if (!profile) { generation++; resetApi(); anonymous(); void clearIdentity(); return; }
      set({ status: 'authenticated', accessToken: session.access_token, user: profile, error: null });
      changeOwner(userOwnerKey(profile.team_id, profile.id));
      const epoch = generation;
      void cacheTask(async () => {
        if (!disposed && epoch === generation) await identityCache?.write(profile);
      }).catch(error => {
        if (!disposed && epoch === generation) set({ error: error instanceof Error ? error : new Error('Не удалось сохранить локальный профиль.') });
      });
    };
    const authenticate = async (action: () => Promise<AuthSessionDto>, restore = false) => {
      const epoch = ++generation;
      resetApi(); anonymous();
      // Queue invalidation before a new account can publish its profile, without
      // delaying the request (the UI must clear the old owner synchronously).
      const invalidation = restore ? Promise.resolve() : clearIdentity();
      set({ status: 'loading', error: null });
      try {
        await startApiAction(action);
        if (epoch !== generation || disposed) return;
        await invalidation;
        if (epoch !== generation || disposed) return;
        await cacheFlight;
      }
      catch (error) {
        if (epoch !== generation || disposed) return;
        if (restore && error instanceof ApiError && error.kind === 'offline' && identityCache) {
          await cacheFlight;
          if (epoch !== generation || disposed) return;
          let profile: UserProfileDto | null = null;
          try { profile = validatedOfflineProfile(await identityCache.read()); } catch { /* Fail closed on inaccessible local storage. */ }
          if (epoch !== generation || disposed) return;
          if (profile) {
            set({ status: 'offline', accessToken: null, user: profile, error: null });
            changeOwner(userOwnerKey(profile.team_id, profile.id)); return;
          }
        }
        anonymous(); await clearIdentity();
        if (epoch !== generation || disposed) return;
        set({ error: error instanceof ApiError && error.kind === 'unauthorized' && restore
          ? null : error instanceof Error ? error : new Error('Не удалось войти.') });
        if (!restore) throw error;
      }
    };
    const unsubscribe = api.subscribe(applySession);
    cleanup = unsubscribe;
    return {
      status: 'anonymous', user: null, accessToken: null, ownerKey: null, error: null,
      login: (login, password) => authenticate(() => api.login(login, password)),
      join: (inviteCode, login, password) => authenticate(() => api.join(inviteCode, login, password)),
      createTeam: (teamCode, teamTitle, leaderLogin, password) => authenticate(() => api.createTeam(teamCode, teamTitle, leaderLogin, password)),
      restoreSession: () => authenticate(() => api.refresh(), true),
      enterGuest: () => {
        generation++; resetApi();
        set({ status: 'guest', user: null, accessToken: null, error: null }); changeOwner('guest');
        return clearIdentity();
      },
      logout: async () => {
        const epoch = ++generation;
        resetApi(); anonymous();
        const invalidation = clearIdentity();
        try { await startApiAction(() => api.logout()); await invalidation; }
        catch (error) {
          await invalidation;
          if (generation === epoch && !disposed) set({ error: error instanceof Error ? error : new Error('Не удалось завершить серверную сессию.') });
          throw error;
        }
      },
    };
  });
  return Object.assign(store, { dispose: () => { generation++; disposed = true; cleanup(); api.clearSession(); return drainCache(); } });
}
