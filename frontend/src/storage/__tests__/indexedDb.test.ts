import 'fake-indexeddb/auto';
import { openDB } from 'idb';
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
    expect(await repo.loadOwner('user:team:b')).toEqual({ projects: [], outbox: [], lossGenerations: {} });
    expect(await repo.loadOwner('guest')).toEqual({ projects: [], outbox: [], lossGenerations: {} });
    repo.close();
  });

  it('preserves per-loss generations across ordinary commits and project mutations', async () => {
    const name = `loss-generations-${crypto.randomUUID()}`;
    let repo = await openRepository(name);
    const project = createEmptyProject('p', 'team');
    await repo.commit('user:team:a', project, [], { loss: 4, absent: 2 });
    const changed = await repo.mutate('user:team:a', 'p', before => ({
      project: { ...before.project!, name: 'Renamed' }, operations: before.operations,
    }));
    expect(changed.lossGenerations).toEqual({ loss: 4, absent: 2 });
    repo.close(); repo = await openRepository(name);
    expect((await repo.loadOwner('user:team:a')).lossGenerations).toEqual({ p: { loss: 4, absent: 2 } });
    repo.close();
  });

  it('reads a legacy record without sidecar and preserves its first generation through reopen', async () => {
    const name = `legacy-loss-generations-${crypto.randomUUID()}`;
    const repo = await openRepository(name);
    const project = createEmptyProject('p', 'team');
    const raw = await openDB(name);
    await raw.put('projects', { ownerKey: 'user:team:a', id: 'p', document: project });
    raw.close();
    expect((await repo.loadOwner('user:team:a')).lossGenerations).toEqual({ p: {} });
    await repo.mutate('user:team:a', 'p', before => ({ project: before.project!, operations: [], lossGenerations: { absent: 1 } }));
    await repo.commit('user:team:a', project, []);
    expect((await repo.loadOwner('user:team:a')).lossGenerations).toEqual({ p: { absent: 1 } });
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
    await repo.putDraftRun('guest', { id: 'r', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: guest.sheets[0]! }, 0);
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
