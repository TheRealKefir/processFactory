import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../data/defaultConfigs';
import { openRepository, type ClientRepository, type OutboxOperation, type OwnerKey } from '../indexedDb';

const repositories: ClientRepository[] = [];
afterEach(() => { repositories.splice(0).forEach((repo) => repo.close()); });
async function open(name: string) { const repo = await openRepository(name); repositories.push(repo); return repo; }
const operation = (revision: number, key = 'project:p'): OutboxOperation => ({ key, ownerKey: 'user:t:u',
  projectId: 'p', localRevision: revision, expectedServerVersion: 7, idempotencyKey: `key-${revision}`,
  kind: 'UPDATE_PROJECT', status: 'pending' });

describe('independent IndexedDB durability regressions', () => {
  it('rolls back both the new snapshot and deleted prior outbox records on a later clone failure', async () => {
    const name = `qa-rollback-${crypto.randomUUID()}`;
    let repo = await open(name);
    const project = createEmptyProject('p', 't'); project.version = 7;
    const original = [operation(1), operation(2, 'second')];
    await repo.commit('user:t:u', project, original);
    const invalid = { ...operation(4, 'uncloneable'), bad: () => undefined } as unknown as OutboxOperation;
    await expect(repo.commit('user:t:u', { ...project, name: 'Must roll back' }, [operation(3), invalid]))
      .rejects.toThrow();
    repo.close(); repo = await open(name);
    expect(await repo.loadOwner('user:t:u')).toEqual({ projects: [project], outbox: original, lossGenerations: { p: {} } });
  });

  it('isolates identical project/run/template IDs across guest, same-team users and other teams', async () => {
    const name = `qa-owner-${crypto.randomUUID()}`;
    let repo = await open(name);
    const owners: OwnerKey[] = ['guest', 'user:t:u', 'user:t:v', 'user:other:u'];
    for (const owner of owners) {
      const project = createEmptyProject('same', owner === 'guest' ? 'guest' : owner.split(':')[1]!);
      project.name = owner;
      await repo.commit(owner, project, []);
      await repo.putDraftRun(owner, { id: 'same', projectId: 'same', sheetId: 'sheet_1', inputSnapshot: project.sheets[0]! }, 0);
      await repo.putTemplate(owner, 'same', project);
    }
    repo.close(); repo = await open(name);
    await repo.deleteOwner('user:t:u');
    for (const owner of owners) {
      const selected = owner === 'user:t:u';
      expect((await repo.loadOwner(owner)).projects.map((p) => p.name)).toEqual(selected ? [] : [owner]);
      expect((await repo.listDraftRuns(owner)).length).toBe(selected ? 0 : 1);
      expect((await repo.getTemplate(owner, 'same'))?.name).toBe(selected ? undefined : owner);
    }
  });

  it('serializes read-modify-write callbacks across separately opened connections', async () => {
    const name = `qa-tx-${crypto.randomUUID()}`, first = await open(name), second = await open(name);
    const project = createEmptyProject('p', 't');
    await first.commit('user:t:u', project, []);
    const append = (letter: string) => (before: Parameters<ClientRepository['mutate']>[2] extends (arg: infer A) => unknown ? A : never) => {
      const next = before.project!;
      return { project: { ...next, name: next.name + letter }, operations: before.operations };
    };
    await Promise.all([first.mutate('user:t:u', 'p', append('A')), second.mutate('user:t:u', 'p', append('B'))]);
    expect((await first.loadOwner('user:t:u')).projects[0]?.name).toBe(project.name + 'AB');
  });

  it.each(['project', 'owner'] as const)('does not leave a draft run after a concurrent %s deletion', async target => {
    const name = `qa-draft-delete-${crypto.randomUUID()}`;
    const first = await open(name), second = await open(name);
    const project = createEmptyProject('p', 'guest');
    const run = { id: 'run', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: project.sheets[0]! };
    await first.commit('guest', project, []);

    const [saving, deleting] = await Promise.allSettled([
      first.putDraftRun('guest', run, 0),
      target === 'project' ? second.deleteProject('guest', 'p') : second.deleteOwner('guest'),
    ]);
    expect(saving.status).toBe('fulfilled'); expect(deleting.status).toBe('fulfilled');
    expect((await first.loadOwner('guest')).projects).toEqual([]);
    expect(await first.listDraftRuns('guest')).toEqual([]);
  });

  it.each(['project', 'owner'] as const)('rejects a draft run queued after a concurrent %s deletion', async target => {
    const name = `qa-delete-draft-${crypto.randomUUID()}`;
    const first = await open(name), second = await open(name);
    const project = createEmptyProject('p', 'guest');
    const run = { id: 'run', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: project.sheets[0]! };
    await first.commit('guest', project, []);

    const [deleting, saving] = await Promise.allSettled([
      target === 'project' ? first.deleteProject('guest', 'p') : first.deleteOwner('guest'),
      second.putDraftRun('guest', run, 0),
    ]);
    expect(deleting.status).toBe('fulfilled');
    expect(saving).toMatchObject({ status: 'rejected', reason: new Error('Проект не найден в локальном хранилище.') });
    expect((await first.loadOwner('guest')).projects).toEqual([]);
    expect(await first.listDraftRuns('guest')).toEqual([]);
  });

  it('preserves a prior draft run when a replacement cannot be cloned', async () => {
    const repo = await open(`qa-draft-rollback-${crypto.randomUUID()}`);
    const project = createEmptyProject('p', 'guest');
    const run = { id: 'run', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: project.sheets[0]! };
    await repo.commit('guest', project, []); await repo.putDraftRun('guest', run, 0);
    const invalid = { ...run, uncloneable: () => undefined };
    await expect(repo.putDraftRun('guest', invalid, 0)).rejects.toThrow();
    expect(await repo.listDraftRuns('guest')).toEqual([run]);
    expect((await repo.loadOwner('guest')).projects).toEqual([project]);
  });
});
