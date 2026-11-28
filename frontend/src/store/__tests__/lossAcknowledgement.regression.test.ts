import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { openRepository, type ClientRepository, type OutboxOperation } from '../../storage/indexedDb';
import type { LossCase8D, ProjectDocument } from '../../types/domain';
import { createProjectStore, type LossConflictDecision, type ProjectGateway } from '../useProjectStore';

const owner = 'user:team:a' as const;
const card = (id = 'loss', version = 7): LossCase8D => ({ id, version, updatedAt: `time-${version}`, sheetId: 'sheet_1',
  nodeOrEdgeId: 'sheet_1_op_1', nodeTitle: 'Узел', mudaType: 'Ожидание', observation: `server-${version}`, whys: [], rootWhyIndex: -1,
  ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
  d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft' });
const conflict = () => new ApiError('conflict', 409, { detail: 'Версия изменилась.', code: 'VERSION_CONFLICT', field_errors: [] });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
const repos: ClientRepository[] = [];
afterEach(() => { repos.splice(0).forEach(repo => repo.close()); });
type Store = ReturnType<typeof createProjectStore>;
const copy = <T,>(value: T): T => structuredClone(value);
const saveOp = (store: Store) => store.getState().outbox.find((op): op is Extract<OutboxOperation, { kind: 'SAVE_LOSS' }> => op.kind === 'SAVE_LOSS')!;
const token = (store: Store, strategy: 'server' | 'overwrite' | 'recreate', version: number | null): LossConflictDecision => ({
  strategy, operationRevision: saveOp(store).localRevision, operationIdempotencyKey: saveOp(store).idempotencyKey,
  observedServerVersion: version,
}) as LossConflictDecision;
async function setup(withConflict = true) {
  const name = `ack-${crypto.randomUUID()}`, repoA = await openRepository(name), repoB = await openRepository(name); repos.push(repoA, repoB);
  const server = createEmptyProject('p', 'team'); server.version = 3; server.losses = [card()];
  const apiA: ProjectGateway = { getProject: async () => copy(server), updateProject: async () => { throw conflict(); },
    saveLoss: async () => { throw conflict(); }, deleteLoss: async () => {} };
  const a = createProjectStore({ repository: repoA, api: apiA }); await a.getState().initialize(owner); await a.getState().openProject(server);
  if (withConflict) { await a.getState().saveLoss('p', { ...card(), observation: 'local' }); await a.getState().sync(); }
  await a.getState().renameProject('p', 'local graph');
  const sending = deferred<ProjectDocument>(), finish = deferred<ProjectDocument>();
  const apiB: ProjectGateway = { ...apiA, updateProject: async project => { sending.resolve(copy(project)); return finish.promise; } };
  const b = createProjectStore({ repository: repoB, api: apiB }); await b.getState().initialize(owner);
  return { a, b, repoA, repoB, apiA, apiB, server, sending: sending.promise, finish: finish.resolve };
}
const staleResponse = (request: ProjectDocument) => ({ ...copy(request), version: 4, losses: [card()] });

describe('loss acknowledgement isolation across separate IndexedDB connections', () => {
  it.each(['before-ack', 'after-ack'] as const)('preserves explicit server acceptance %s without rolling a card back', async order => {
    const { a, b, repoA, server, sending, finish } = await setup();
    const syncing = b.getState().sync(), request = await sending;
    server.losses = [card('loss', 8)];
    if (order === 'after-ack') { finish(staleResponse(request)); await syncing; }
    await a.getState().resolveLossConflict('p', 'loss', token(a, 'server', 8));
    if (order === 'before-ack') { finish(staleResponse(request)); await syncing; }
    const snapshot = await repoA.loadOwner(owner);
    expect(snapshot.projects[0]?.losses).toEqual([card('loss', 8)]);
    expect(snapshot.outbox).toEqual([]);
    expect(snapshot.projects[0]?.syncMetadata?.serverVersion).toBe(4);
  });

  it.each(['before-ack', 'after-ack'] as const)('preserves explicitly accepted server deletion %s', async order => {
    const { a, b, repoA, server, sending, finish } = await setup();
    const syncing = b.getState().sync(), request = await sending; server.losses = [];
    if (order === 'after-ack') { finish(staleResponse(request)); await syncing; }
    await a.getState().resolveLossConflict('p', 'loss', token(a, 'server', null));
    if (order === 'before-ack') { finish(staleResponse(request)); await syncing; }
    const snapshot = await repoA.loadOwner(owner);
    expect(snapshot.projects[0]?.losses).toEqual([]); expect(snapshot.outbox).toEqual([]);
  });

  it.each(['overwrite', 'recreate'] as const)('preserves %s after its SAVE is acknowledged before a stale graph response', async strategy => {
    const { a, b, repoA, apiA, server, sending, finish } = await setup();
    const syncing = b.getState().sync(), request = await sending;
    server.losses = strategy === 'overwrite' ? [card('loss', 8)] : [];
    await a.getState().resolveLossConflict('p', 'loss', token(a, strategy, strategy === 'overwrite' ? 8 : null));
    const expected = strategy === 'overwrite' ? 8 : null;
    const resolved = copy(saveOp(a));
    expect(resolved.expectedServerVersion).toBe(expected);
    if (strategy === 'recreate') { expect(resolved.loss).not.toHaveProperty('version'); expect(resolved.submitted).toBe(false); }
    // A's duplicate UPDATE conflicts; its independent SAVE still succeeds.
    apiA.updateProject = async () => { throw conflict(); };
    apiA.saveLoss = async (_id, loss, base) => ({ ...loss, version: (base ?? 0) + 1, updatedAt: 'new-ack' });
    await a.getState().sync(); const accepted = await repoA.loadOwner(owner);
    finish(staleResponse(request)); await syncing;
    const final = await repoA.loadOwner(owner);
    expect(final.projects[0]?.losses).toEqual(accepted.projects[0]?.losses);
    expect(accepted.projects[0]?.losses[0]).toMatchObject({ observation: 'local', version: strategy === 'overwrite' ? 9 : 1 });
    expect(final.outbox).toEqual([]);
  });

  it.each(['overwrite', 'recreate'] as const)('preserves queued %s in either transaction order relative to a graph acknowledgement', async strategy => {
    for (const resolveFirst of [true, false]) {
      const { a, b, repoA, server, sending, finish } = await setup();
      const syncing = b.getState().sync(), request = await sending;
      server.losses = strategy === 'overwrite' ? [card('loss', 8)] : [];
      if (!resolveFirst) { finish(staleResponse(request)); await syncing; }
      await a.getState().resolveLossConflict('p', 'loss', token(a, strategy, strategy === 'overwrite' ? 8 : null));
      const chosen = copy(saveOp(a));
      if (resolveFirst) { finish(staleResponse(request)); await syncing; }
      const final = await repoA.loadOwner(owner);
      expect(final.outbox).toEqual([chosen]); expect(final.projects[0]?.losses).toEqual([chosen.loss]);
    }
  });

  it('keeps an acknowledged DELETE absent when the request already captured its tombstone and no loss', async () => {
    const { a, b, repoA, apiA, sending, finish } = await setup(false);
    await a.getState().deleteLoss('p', 'loss');
    const syncing = b.getState().sync(), request = await sending;
    expect(request.losses).toEqual([]);
    apiA.updateProject = async () => { throw conflict(); }; await a.getState().sync();
    const accepted = await repoA.loadOwner(owner);
    expect(accepted.outbox.map(op => op.kind)).toEqual(['UPDATE_PROJECT']);
    finish(staleResponse(request)); await syncing;
    expect((await repoA.loadOwner(owner)).projects[0]?.losses).toEqual([]);
  });

  it('keeps a never-submitted create removed after graph request capture', async () => {
    const { a, b, repoA, sending, finish } = await setup(false);
    const fresh = card('new'); delete fresh.version; await a.getState().saveLoss('p', fresh);
    const syncing = b.getState().sync(), request = await sending;
    await a.getState().deleteLoss('p', 'new');
    finish({ ...staleResponse(request), losses: [card(), card('new', 1)] }); await syncing;
    expect((await repoA.loadOwner(owner)).projects[0]?.losses.map(loss => loss.id)).toEqual(['loss']);
  });

  it('retains later independent durable losses/operations/history while adopting untouched remote changes', async () => {
    const { a, b, repoA, server, sending, finish } = await setup(false);
    server.losses.push(card('remove'), card('higher', 10), card('untouched', 2));
    // Seed all resources before the UPDATE request.
    await repoA.mutate(owner, 'p', before => ({ project: { ...before.project!, losses: copy(server.losses) }, operations: before.operations }));
    const syncing = b.getState().sync(), request = await sending;
    // These are separate durable writes while B's old request is in flight.
    const other = createEmptyProject('other', 'team'); await a.getState().openProject(other);
    await a.getState().renameProject('other', 'unrelated');
    await a.getState().editSheet('p', 'sheet_1', sheet => { sheet.name = 'later graph'; });
    await a.getState().saveLoss('p', { ...card(), observation: 'pending other edit' });
    await a.getState().saveLoss('p', { ...card('independent-conflict'), observation: 'another conflict' });
    await repoA.mutate(owner, 'p', before => ({ project: before.project!, operations: before.operations.map(op =>
      op.kind === 'SAVE_LOSS' && op.lossId === 'independent-conflict' ? { ...op, status: 'conflict', serverVersion: 30 } : op) }));
    await a.getState().deleteLoss('p', 'remove');
    await repoA.mutate(owner, 'p', before => ({ project: { ...before.project!, losses: [...before.project!.losses, card('durable-new', 1)] }, operations: before.operations }));
    const latest = await repoA.loadOwner(owner), history = copy(a.getState().historyBySheetId);
    finish({ ...staleResponse(request), losses: [card('loss', 8), card('remove'), card('higher', 9), card('remote-new', 1)] }); await syncing;
    const final = await repoA.loadOwner(owner), project = final.projects.find(item => item.id === 'p')!;
    expect(project.losses.find(loss => loss.id === 'loss')?.observation).toBe('pending other edit');
    expect(project.losses.some(loss => loss.id === 'remove')).toBe(false);
    expect(project.losses.some(loss => loss.id === 'untouched')).toBe(false);
    expect(project.losses.find(loss => loss.id === 'higher')?.version).toBe(10);
    expect(project.losses.find(loss => loss.id === 'remote-new')?.version).toBe(1);
    expect(project.losses.find(loss => loss.id === 'durable-new')?.version).toBe(1);
    expect(project.losses.find(loss => loss.id === 'independent-conflict')?.observation).toBe('another conflict');
    expect(project.sheets[0]?.name).toBe('later graph');
    expect(final.outbox.filter(op => op.kind !== 'UPDATE_PROJECT')).toEqual(latest.outbox.filter(op => op.kind !== 'UPDATE_PROJECT'));
    expect(final.projects.find(item => item.id === 'other')).toEqual(latest.projects.find(item => item.id === 'other'));
    expect(final.outbox.find(op => op.projectId === 'other')).toEqual(latest.outbox.find(op => op.projectId === 'other'));
    expect(a.getState().historyBySheetId).toEqual(history);
    await a.getState().undo('p', 'sheet_1');
    expect((await repoA.loadOwner(owner)).projects.find(project => project.id === 'p')?.sheets[0]?.name).not.toBe('later graph');
  });

  it.each(['update', 'delete', 'lower', 'equal', 'new'] as const)('adopts an unrelated remote %s when that resource has no later local change', async change => {
    const { b, repoA, sending, finish } = await setup(false);
    const syncing = b.getState().sync(), request = await sending;
    const losses = change === 'delete' ? [] : change === 'lower' ? [card('loss', 6)] : change === 'equal' ? [{ ...card(), observation: 'same-version stale' }]
      : change === 'new' ? [card(), card('new', 1)] : [card('loss', 8)];
    finish({ ...staleResponse(request), losses }); await syncing;
    expect((await repoA.loadOwner(owner)).projects[0]?.losses).toEqual(change === 'lower' || change === 'equal' ? [card()] : losses);
  });

  it('compares resource contents independent of property insertion order', async () => {
    const { b, repoA, sending, finish } = await setup(false);
    const syncing = b.getState().sync(), request = await sending;
    await repoA.mutate(owner, 'p', before => ({ project: { ...before.project!, losses: before.project!.losses.map(loss =>
      Object.fromEntries(Object.entries(loss).reverse()) as unknown as LossCase8D) }, operations: before.operations }));
    finish({ ...staleResponse(request), losses: [card('loss', 8)] }); await syncing;
    expect((await repoA.loadOwner(owner)).projects[0]?.losses).toEqual([card('loss', 8)]);
  });

  it.each(['decision', 'preview'] as const)('rejects an old %s after another connection accepts, reopens and creates a new same-card conflict', async path => {
    const { a, b, repoA, apiA, apiB, server } = await setup();
    // Remove the unrelated graph operation so a fresh DTO can be opened after acceptance.
    await repoA.mutate(owner, 'p', before => ({ project: before.project!, operations: before.operations.filter(op => op.kind === 'SAVE_LOSS') }));
    await a.getState().initialize(owner); await b.getState().initialize(owner);
    const reading = deferred<void>(), finishRead = deferred<ProjectDocument>();
    apiA.getProject = async () => { reading.resolve(); return finishRead.promise; };
    const original = copy(saveOp(a));
    const held = path === 'decision' ? a.getState().resolveLossConflict('p', 'loss', token(a, 'server', 7))
      : a.getState().loadLossConflict('p', 'loss');
    await reading.promise;
    await b.getState().resolveLossConflict('p', 'loss', token(b, 'server', 7));
    await b.getState().openProject(copy(server));
    await b.getState().saveLoss('p', { ...card(), observation: 'new unrelated conflict' });
    apiB.saveLoss = async () => { throw conflict(); }; await b.getState().sync();
    const before = await repoA.loadOwner(owner), fresh = before.outbox[0]!;
    expect(fresh.idempotencyKey).not.toBe(original.idempotencyKey);
    finishRead.resolve(copy(server)); await expect(held).rejects.toThrow(/измен/i);
    expect(await repoA.loadOwner(owner)).toEqual(before);
  });

  it('keeps the durable local revision monotonic across a clean server reopen', async () => {
    const { a, repoA, apiA, server } = await setup(false);
    apiA.updateProject = async project => ({ ...project, version: 4 }); await a.getState().sync();
    const before = (await repoA.loadOwner(owner)).projects[0]!.syncMetadata!.localRevision;
    await a.getState().openProject(copy(server));
    expect((await repoA.loadOwner(owner)).projects[0]?.syncMetadata?.localRevision).toBeGreaterThanOrEqual(before);
    await a.getState().saveLoss('p', card()); expect(saveOp(a).localRevision).toBeGreaterThan(before);
  });

  it.each(['decision', 'preview'] as const)('checks the immutable operation key in %s even when a legacy numeric revision is reused', async path => {
    const { a, repoA, apiA, server } = await setup();
    const reading = deferred<void>(), release = deferred<ProjectDocument>();
    apiA.getProject = async () => { reading.resolve(); return release.promise; };
    const held = path === 'decision' ? a.getState().resolveLossConflict('p', 'loss', token(a, 'server', 7)) : a.getState().loadLossConflict('p', 'loss');
    await reading.promise;
    await repoA.mutate(owner, 'p', before => ({ project: before.project!, operations: before.operations.map(op =>
      op.kind === 'SAVE_LOSS' ? { ...op, idempotencyKey: 'new-independent-operation', loss: { ...op.loss, observation: 'new resource incarnation' } } : op) }));
    const latest = await repoA.loadOwner(owner); release.resolve(copy(server));
    await expect(held).rejects.toThrow(/измен/i); expect(await repoA.loadOwner(owner)).toEqual(latest);
  });

  it.each(['update', 'loss'] as const)('does not consume or rebase a different %s operation after an older successful response', async kind => {
    const { a, b, repoA, apiB, sending, finish } = await setup(false);
    const lossSent = deferred<void>(), lossReply = deferred<LossCase8D>();
    if (kind === 'loss') {
      await repoA.mutate(owner, 'p', before => ({ project: before.project!, operations: [] }));
      await a.getState().saveLoss('p', { ...card(), observation: 'sent' });
      apiB.saveLoss = async () => { lossSent.resolve(); return lossReply.promise; };
    }
    const syncing = b.getState().sync(); const request = kind === 'update' ? await sending : (await lossSent.promise, undefined);
    await repoA.mutate(owner, 'p', before => ({ project: before.project!, operations: before.operations.map(op => ({
      ...op, idempotencyKey: 'unrelated-new-key', status: 'conflict', serverVersion: 12,
      ...(op.kind === 'SAVE_LOSS' ? { loss: { ...op.loss, observation: 'new conflict' } } : {}),
    })) }));
    const latest = await repoA.loadOwner(owner);
    if (request) finish(staleResponse(request)); else lossReply.resolve(card('loss', 8)); await syncing;
    const final = await repoA.loadOwner(owner);
    expect(final.outbox).toEqual(latest.outbox);
    expect(final.projects[0]?.losses).toEqual(latest.projects[0]?.losses);
  });

  it('keeps a new loss operation and its conflict metadata unchanged when an old SAVE later fails', async () => {
    const { a, b, repoA, apiB } = await setup(false), sending = deferred<void>(), release = deferred<void>();
    await repoA.mutate(owner, 'p', before => ({ project: before.project!, operations: [] }));
    await a.getState().saveLoss('p', { ...card(), observation: 'sent' });
    apiB.saveLoss = async () => { sending.resolve(); await release.promise; throw conflict(); };
    const syncing = b.getState().sync(); await sending.promise;
    await a.getState().saveLoss('p', { ...card(), observation: 'new conflict' });
    await repoA.mutate(owner, 'p', before => ({ project: before.project!, operations: before.operations.map(op => ({
      ...op, status: 'conflict', serverVersion: 50, serverUpdatedAt: 'new-conflict-time',
    })) }));
    const latest = await repoA.loadOwner(owner); release.resolve(); await syncing;
    expect(await repoA.loadOwner(owner)).toEqual(latest);
  });

  it('does not lower a newer graph OCC base or coalesced operation when a previous UPDATE completes', async () => {
    const { a, b, repoA, sending, finish } = await setup(false);
    const syncing = b.getState().sync(), request = await sending;
    await a.getState().renameProject('p', 'later graph');
    await repoA.mutate(owner, 'p', before => ({ project: { ...before.project!, version: 12,
      syncMetadata: { ...before.project!.syncMetadata!, serverVersion: 12 } },
      operations: before.operations.map(op => ({ ...op, expectedServerVersion: 12 })) }));
    const latest = await repoA.loadOwner(owner); finish(staleResponse(request)); await syncing;
    const final = await repoA.loadOwner(owner);
    expect(final.outbox).toEqual(latest.outbox); expect(final.projects[0]?.version).toBe(12);
    expect(final.projects[0]?.syncMetadata?.serverVersion).toBe(12);
    expect(final.projects[0]?.name).toBe('later graph');
  });

  it('rejects a graph conflict choice after a different connection changes a loss during its GET', async () => {
    const { a, b, repoA, apiA, server } = await setup();
    await a.getState().sync();
    const reading = deferred<void>(), finish = deferred<ProjectDocument>();
    apiA.getProject = async () => { reading.resolve(); return finish.promise; };
    const resolving = a.getState().resolveConflict('p', 'server'); await reading.promise;
    await b.getState().saveLoss('p', { ...card(), observation: 'new durable loss during graph preview' });
    const latest = await repoA.loadOwner(owner); finish.resolve(copy(server));
    await expect(resolving).rejects.toThrow(/измен/i);
    expect(await repoA.loadOwner(owner)).toEqual(latest);
  });
});
