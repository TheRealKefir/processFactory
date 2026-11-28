import { openDB } from 'idb';
import type { UserProfileDto } from '../api/dto';

export interface OfflineIdentityCache {
  read(): Promise<UserProfileDto | null>;
  write(profile: UserProfileDto): Promise<void>;
  clear(): Promise<void>;
}
const fields = ['id', 'login', 'team_id', 'team_code', 'team_title', 'role'] as const;
/** A local workspace hint grants no server session or permissions. */
export function validatedOfflineProfile(value: unknown): UserProfileDto | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!fields.every(key => typeof raw[key] === 'string' && raw[key].length > 0 && raw[key].length <= 200)
    || !['leader', 'analyst', 'developer', 'checker'].includes(String(raw.role))
    || String(raw.id).includes(':') || String(raw.team_id).includes(':')) return null;
  return Object.fromEntries(fields.map(key => [key, raw[key]])) as unknown as UserProfileDto;
}

export async function openOfflineIdentityCache(name = 'process-factory-offline-identity') {
  const db = await openDB(name, 1, { upgrade(database) { database.createObjectStore('identity'); } });
  const clear = async () => { await db.delete('identity', 'current'); };
  return {
    async read(): Promise<UserProfileDto | null> {
      const record: unknown = await db.get('identity', 'current');
      if (record === undefined) return null;
      const raw = record as { schemaVersion?: unknown; profile?: unknown } | null;
      const profile = validatedOfflineProfile(raw?.profile);
      if (!raw || raw.schemaVersion !== 1 || !profile || !raw.profile
        || Object.keys(raw).some(key => !['schemaVersion', 'profile'].includes(key))
        || Object.keys(raw.profile).some(key => !fields.includes(key as typeof fields[number]))) {
        await clear(); return null;
      }
      return profile;
    },
    async write(value: UserProfileDto): Promise<void> {
      const profile = validatedOfflineProfile(value);
      if (!profile) throw new TypeError('Некорректный локальный профиль владельца.');
      await db.put('identity', { schemaVersion: 1, profile }, 'current');
    },
    clear,
    close: () => db.close(),
  } satisfies OfflineIdentityCache & { close(): void };
}
