import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptySheet } from '../../data/defaultConfigs';
import { computeInputHash } from '../../engine/hash';
import { openRepository, type ClientRepository, type DraftRun } from '../indexedDb';

const repositories: ClientRepository[] = [];
afterEach(() => repositories.splice(0).forEach(repository => repository.close()));
async function setup() {
  const repository = await openRepository(`snapshot-revision-${crypto.randomUUID()}`);
  repositories.push(repository);
  const project = createEmptyProject('p', 'guest');
  project.syncMetadata = { localRevision: 4, serverVersion: null, syncState: 'offline', lastSyncedAt: null };
  await repository.commit('guest', project, []);
  const run: DraftRun = { id: 'run', projectId: 'p', sheetId: 'sheet_1', inputSnapshot: structuredClone(project.sheets[0]!) };
  return { repository, project, run };
}

describe('whole-sheet snapshot capture at a durable local revision', () => {
  it('refuses new snapshots when another durable project sheet has invalid hierarchy', async () => {
    const { repository, project, run } = await setup();
    const invalid = createEmptySheet('other'); invalid.hierarchy = { containers: [] };
    project.sheets.push(invalid);
    await repository.commit('guest', project, []);
    await expect(repository.putDraftRun('guest', run, 4)).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns('guest')).toEqual([]);
    expect((await repository.loadOwner('guest')).projects[0]).toEqual(project);
  });

  it('refuses an earlier revision even when its input hash did not change', async () => {
    const { repository, project, run } = await setup(), before = structuredClone(run);
    project.sheets[0]!.hierarchy = { containers: [{ id: 'P', title: 'Процесс', parentContainerId: null,
      memberEntityIds: [project.sheets[0]!.nodes[1]!.id] }] };
    project.syncMetadata!.localRevision = 5;
    await repository.commit('guest', project, []);
    expect(computeInputHash(project.sheets[0]!)).toBe(computeInputHash(run.inputSnapshot));
    await expect(repository.putDraftRun('guest', run, 4)).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns('guest')).toEqual([]);
    expect(run).toEqual(before);
  });

  it('refuses a whole-sheet mismatch even if the caller supplies the latest revision and hash', async () => {
    const { repository, project, run } = await setup();
    run.inputSnapshot.name = 'Old name';
    expect(computeInputHash(run.inputSnapshot)).toBe(computeInputHash(project.sheets[0]!));
    await expect(repository.putDraftRun('guest', run, 4)).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns('guest')).toEqual([]);
  });

  it.each(['sheetId', 'snapshotId'] as const)('rejects a mismatched %s instead of storing an unrelated sheet', async mismatch => {
    const { repository, run } = await setup();
    if (mismatch === 'sheetId') run.sheetId = 'missing';
    else run.inputSnapshot.id = 'missing';
    await expect(repository.putDraftRun('guest', run, 4)).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns('guest')).toEqual([]);
  });

  it.each([-1, NaN, Infinity, 4.5, undefined])('rejects invalid or missing expected revision %s', async revision => {
    const { repository, run } = await setup();
    await expect(repository.putDraftRun('guest', run, revision as number)).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns('guest')).toEqual([]);
  });

  it('rechecks owner-generation permission inside the transaction before any snapshot write', async () => {
    const { repository, run } = await setup();
    let active = true;
    const pending = repository.putDraftRun('guest', run, 4, () => active);
    active = false;
    await expect(pending).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns('guest')).toEqual([]);
  });

  it('copies the submitted snapshot before yielding and keeps the exact durable input', async () => {
    const { repository, project, run } = await setup();
    const pending = repository.putDraftRun('guest', run, 4);
    run.inputSnapshot.name = 'Mutated by caller';
    await pending;
    expect((await repository.listDraftRuns('guest'))[0]!.inputSnapshot).toEqual(project.sheets[0]);
    expect((await repository.loadOwner('guest')).projects[0]).toEqual(project);
  });

  it('accepts equal data regardless of object-key order without normalizing the saved source', async () => {
    const { repository, project, run } = await setup();
    run.inputSnapshot = Object.fromEntries(Object.entries(run.inputSnapshot).reverse()) as typeof run.inputSnapshot;
    await repository.putDraftRun('guest', run, 4);
    expect((await repository.listDraftRuns('guest'))[0]).toEqual(run);
    expect((await repository.loadOwner('guest')).projects[0]).toEqual(project);
  });

  it('does not confuse a NaN draft with null when comparing complete input', async () => {
    const { repository, project, run } = await setup();
    project.sheets[0]!.nodes[1]!.timeValue = NaN;
    await repository.commit('guest', project, []);
    run.inputSnapshot.nodes[1]!.timeValue = null;
    await expect(repository.putDraftRun('guest', run, 4)).rejects.toMatchObject({ code: 'STALE_SNAPSHOT' });
    expect(await repository.listDraftRuns('guest')).toEqual([]);
  });
});
