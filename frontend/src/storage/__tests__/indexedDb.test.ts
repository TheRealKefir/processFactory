import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../data/defaultConfigs';
import { openRepository, type OutboxOperation } from '../indexedDb';

describe('durable owner-scoped storage', () => {
  it('atomically recovers snapshots and coalesced outbox after closing the connection', async () => {
    const name = `storage-${crypto.randomUUID()}`;
    let repo = await openRepository(name);
    const doc = createEmptyProject('p', 'team');
    doc.syncMetadata = { localRevision: 1, serverVersion: 1, syncState: 'pending', lastSyncedAt: null };
    const op: OutboxOperation = { key: 'project:p', ownerKey: 'user:team:a', projectId: 'p', kind: 'UPDATE_PROJECT', localRevision: 1, expectedServerVersion: 1, idempotencyKey: 'key', status: 'pending' };
    await repo.commit('user:team:a', doc, [op]);
    repo.close();
    repo = await openRepository(name);
    expect((await repo.loadOwner('user:team:a')).projects[0]?.syncMetadata?.localRevision).toBe(1);
    expect((await repo.loadOwner('user:team:a')).outbox).toEqual([op]);
    expect(await repo.loadOwner('user:team:b')).toEqual({ projects: [], outbox: [] });
    expect(await repo.loadOwner('guest')).toEqual({ projects: [], outbox: [] });
    repo.close();
  });

  it('rejects mismatched ownership without partially replacing the saved snapshot', async () => {
    const repo = await openRepository(`atomic-${crypto.randomUUID()}`);
    const doc = createEmptyProject('p', 'team');
    await repo.commit('user:team:a', doc, []);
    await expect(repo.commit('user:other:a', { ...doc, name: 'Нельзя' }, [])).rejects.toThrow();
    expect((await repo.loadOwner('user:team:a')).projects[0]?.name).toBe('Новый процесс');
    expect((await repo.loadOwner('user:other:a')).projects).toEqual([]);
    repo.close();
  });

  it('isolates draft runs/templates and deletes only the selected owner data', async () => {
    const repo = await openRepository(`extras-${crypto.randomUUID()}`);
    const guest = createEmptyProject('p', 'guest');
    await repo.commit('guest', guest, []);
    await repo.putTemplate('guest', 'custom', guest);
    await repo.putDraftRun('guest', { id: 'r', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: guest.sheets[0]! });
    expect((await repo.listDraftRuns('guest')).length).toBe(1);
    expect(await repo.getTemplate('user:team:a', 'custom')).toBeUndefined();
    await repo.commit('user:team:a', createEmptyProject('p', 'team'), []);
    await repo.deleteOwner('guest');
    expect(await repo.listDraftRuns('guest')).toEqual([]);
    expect(await repo.getTemplate('guest', 'custom')).toBeUndefined();
    expect((await repo.loadOwner('user:team:a')).projects).toHaveLength(1);
    repo.close();
  });
});

it('rolls back a project write when its outbox write fails structured cloning', async () => {
  const repo = await openRepository(`rollback-${crypto.randomUUID()}`);
  const document = createEmptyProject('p', 'team');
  await repo.commit('user:team:a', document, []);
  const invalid = { key: 'project:p', ownerKey: 'user:team:a', projectId: 'p', kind: 'UPDATE_PROJECT', localRevision: 1, expectedServerVersion: 1, idempotencyKey: 'id', status: 'pending', uncloneable: () => {} } as OutboxOperation;
  await expect(repo.commit('user:team:a', { ...document, name: 'Не должно сохраниться' }, [invalid])).rejects.toThrow();
  expect((await repo.loadOwner('user:team:a')).projects[0]?.name).toBe('Новый процесс');
  expect((await repo.loadOwner('user:team:a')).outbox).toEqual([]);
  repo.close();
});
