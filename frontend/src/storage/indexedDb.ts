import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { assertSupportedDocumentVersions } from '../types/documentVersion';
import { migrateProjectDocument, type LossCase8D, type ProcessSheet, type ProjectDocument } from '../types/domain';

export type OwnerKey = 'guest' | `user:${string}:${string}`;
export function userOwnerKey(teamId: string, userId: string): OwnerKey {
  if (!teamId || !userId || teamId.includes(':') || userId.includes(':')) throw new TypeError('Некорректный владелец');
  return `user:${teamId}:${userId}`;
}
export function assertOwnership(owner: OwnerKey, project: ProjectDocument): void {
  const parts = owner.split(':');
  if (owner === 'guest' ? project.teamId !== 'guest' : parts.length !== 3 || parts[0] !== 'user' || !parts[2] || parts[1] !== project.teamId) {
    throw new Error('Проект принадлежит другому владельцу.');
  }
}
interface OperationBase {
  key: string; ownerKey: OwnerKey; projectId: string; localRevision: number;
  expectedServerVersion: number | null; idempotencyKey: string; status: 'pending' | 'conflict';
  submitted?: boolean; // False only for known-unsent creates; absent legacy values are uncertain.
  serverVersion?: number; serverUpdatedAt?: string;
}
export type OutboxOperation = OperationBase & (
  | { kind: 'UPDATE_PROJECT' }
  | { kind: 'SAVE_LOSS'; lossId: string; loss: LossCase8D }
  | { kind: 'DELETE_LOSS'; lossId: string }
);
export interface DraftRun {
  id: string; projectId: string; sheetId: string; inputSnapshot: ProcessSheet;
  analysis?: import('../types/domain').SheetAnalysisResult;
}
interface ProjectRecord { ownerKey: OwnerKey; id: string; document: ProjectDocument; lossGenerations?: LossGenerationMap }
interface OutboxRecord { ownerKey: OwnerKey; key: string; operation: OutboxOperation }
interface DraftRunRecord { ownerKey: OwnerKey; id: string; run: DraftRun }
interface TemplateRecord { ownerKey: OwnerKey; id: string; document: ProjectDocument }
interface FactorySchema extends DBSchema {
  projects: { key: [OwnerKey, string]; value: ProjectRecord; indexes: { 'by-owner': OwnerKey } };
  outbox: { key: [OwnerKey, string]; value: OutboxRecord; indexes: { 'by-owner': OwnerKey } };
  draftRuns: { key: [OwnerKey, string]; value: DraftRunRecord; indexes: { 'by-owner': OwnerKey } };
  templates: { key: [OwnerKey, string]; value: TemplateRecord; indexes: { 'by-owner': OwnerKey } };
}
export type LossGenerationMap = Record<string, number>;
export interface OwnerSnapshot { projects: ProjectDocument[]; outbox: OutboxOperation[]; lossGenerations: Record<string, LossGenerationMap> }
export interface ProjectSnapshot { project: ProjectDocument | undefined; operations: OutboxOperation[]; lossGenerations: LossGenerationMap }
export interface ProjectMutation { project: ProjectDocument; operations: OutboxOperation[]; lossGenerations?: LossGenerationMap }

function normalizedLossGenerations(value: unknown): LossGenerationMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value);
  if (entries.some(([, generation]) => typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0)) return {};
  return Object.fromEntries(entries) as LossGenerationMap;
}

function upgradeProjectRecord(owner: OwnerKey, record: ProjectRecord) {
  assertOwnership(owner, record.document);
  if (record.id !== record.document.id) throw new Error('Идентификатор локального проекта не совпадает с ключом.');
  const upgraded = migrateProjectDocument(record.document);
  return { record: { ...record, document: upgraded.document }, migrated: upgraded.migrated };
}

/** Все доменные записи имеют составной ключ владельца; токены сюда не передаются. */
export class ClientRepository {
  constructor(private readonly db: IDBPDatabase<FactorySchema>) {}
  close(): void { this.db.close(); }
  async loadOwner(owner: OwnerKey): Promise<OwnerSnapshot> {
    const tx = this.db.transaction(['projects', 'outbox'], 'readwrite');
    try {
      const [projects, outbox] = await Promise.all([
        tx.objectStore('projects').index('by-owner').getAll(owner),
        tx.objectStore('outbox').index('by-owner').getAll(owner),
      ]);
      projects.forEach(item => assertSupportedDocumentVersions(item.document));
      const upgraded = projects.map(item => upgradeProjectRecord(owner, item));
      for (const item of upgraded) {
        if (item.migrated) await tx.objectStore('projects').put(item.record);
      }
      // Outbox identities/bases and all sidecars remain untouched in this transaction.
      await tx.done;
      return { projects: upgraded.map(item => item.record.document),
        outbox: outbox.map(item => item.operation).sort((a, b) => a.localRevision - b.localRevision || a.key.localeCompare(b.key)),
        lossGenerations: Object.fromEntries(projects.map(item => [item.id, normalizedLossGenerations(item.lossGenerations)])) };
    } catch (error) {
      try { tx.abort(); } catch { /* Транзакция могла уже завершиться. */ }
      await tx.done.catch(() => undefined);
      throw error;
    }
  }
  async commit(owner: OwnerKey, project: ProjectDocument, operations: OutboxOperation[], lossGenerations?: LossGenerationMap): Promise<void> {
    await this.mutate(owner, project.id, () => ({ project, operations, lossGenerations }));
  }
  /** callback синхронен: между чтением и записью нет сетевых await. */
  async mutate(owner: OwnerKey, id: string, update: (snapshot: ProjectSnapshot) => ProjectMutation | undefined): Promise<ProjectSnapshot> {
    const tx = this.db.transaction(['projects', 'outbox'], 'readwrite');
    const projects = tx.objectStore('projects');
    const outbox = tx.objectStore('outbox');
    try {
      const current = await projects.get([owner, id]);
      const upgraded = current ? upgradeProjectRecord(owner, current) : undefined;
      const records = (await outbox.index('by-owner').getAll(owner)).filter(item => item.operation.projectId === id);
      if (upgraded?.migrated) await projects.put(upgraded.record);
      const before: ProjectSnapshot = { project: upgraded?.record.document, operations: records.map(item => item.operation),
        lossGenerations: normalizedLossGenerations(current?.lossGenerations) };
      const next = update(before);
      if (!next) { await tx.done; return before; }
      const document = migrateProjectDocument(next.project).document;
      assertOwnership(owner, document);
      if (next.project.id !== id || next.operations.some(op => op.ownerKey !== owner || op.projectId !== id)
        || new Set(next.operations.map(op => op.key)).size !== next.operations.length) throw new Error('Некорректная операция синхронизации.');
      const nextLossGenerations = normalizedLossGenerations(next.lossGenerations ?? before.lossGenerations);
      await projects.put({ ownerKey: owner, id, document, lossGenerations: nextLossGenerations });
      for (const record of records) await outbox.delete([owner, record.key]);
      for (const operation of next.operations) await outbox.put({ ownerKey: owner, key: operation.key, operation });
      await tx.done;
      return { project: document, operations: structuredClone(next.operations), lossGenerations: structuredClone(nextLossGenerations) };
    } catch (error) {
      try { tx.abort(); } catch { /* Транзакция могла уже завершиться. */ }
      await tx.done.catch(() => undefined);
      throw error;
    }
  }
  async putDraftRun(owner: OwnerKey, run: DraftRun): Promise<void> {
    const tx = this.db.transaction(['projects', 'draftRuns'], 'readwrite');
    try {
      const project = await tx.objectStore('projects').get([owner, run.projectId]);
      if (!project) throw new Error('Проект не найден в локальном хранилище.');
      assertSupportedDocumentVersions(project.document);
      assertSupportedDocumentVersions({ schemaVersion: project.document.schemaVersion, sheets: [run.inputSnapshot] });
      await tx.objectStore('draftRuns').put({ ownerKey: owner, id: run.id, run });
      await tx.done;
    } catch (error) {
      try { tx.abort(); } catch { /* Транзакция могла уже завершиться. */ }
      await tx.done.catch(() => undefined);
      throw error;
    }
  }
  async listDraftRuns(owner: OwnerKey): Promise<DraftRun[]> {
    return (await this.db.getAllFromIndex('draftRuns', 'by-owner', owner)).map(item => item.run);
  }
  async putTemplate(owner: OwnerKey, id: string, document: ProjectDocument): Promise<void> {
    assertSupportedDocumentVersions(document);
    const tx = this.db.transaction('templates', 'readwrite');
    try {
      const current = await tx.store.get([owner, id]);
      if (current) assertSupportedDocumentVersions(current.document);
      assertSupportedDocumentVersions(document);
      await tx.store.put({ ownerKey: owner, id, document: migrateProjectDocument(document).document });
      await tx.done;
    } catch (error) {
      try { tx.abort(); } catch { /* Транзакция могла уже завершиться. */ }
      await tx.done.catch(() => undefined);
      throw error;
    }
  }
  async getTemplate(owner: OwnerKey, id: string): Promise<ProjectDocument | undefined> {
    const document = (await this.db.get('templates', [owner, id]))?.document;
    return document ? migrateProjectDocument(document).document : undefined;
  }
  async deleteProject(owner: OwnerKey, id: string): Promise<void> {
    const tx = this.db.transaction(['projects', 'outbox', 'draftRuns'], 'readwrite');
    await tx.objectStore('projects').delete([owner, id]);
    for (const record of await tx.objectStore('outbox').index('by-owner').getAll(owner)) {
      if (record.operation.projectId === id) await tx.objectStore('outbox').delete([owner, record.key]);
    }
    for (const record of await tx.objectStore('draftRuns').index('by-owner').getAll(owner)) {
      if (record.run.projectId === id) await tx.objectStore('draftRuns').delete([owner, record.id]);
    }
    await tx.done;
  }
  async deleteOwner(owner: OwnerKey): Promise<void> {
    const tx = this.db.transaction(['projects', 'outbox', 'draftRuns', 'templates'], 'readwrite');
    for (const name of tx.objectStoreNames) {
      const store = tx.objectStore(name);
      for (const key of await store.index('by-owner').getAllKeys(owner)) await store.delete(key);
    }
    await tx.done;
  }
}
export async function openRepository(name = 'process_factory_db'): Promise<ClientRepository> {
  const db = await openDB<FactorySchema>(name, 1, {
    upgrade(database) {
      for (const name of ['projects', 'outbox', 'draftRuns', 'templates'] as const) {
        const store = database.createObjectStore(name, { keyPath: ['ownerKey', name === 'outbox' ? 'key' : 'id'] });
        store.createIndex('by-owner', 'ownerKey');
      }
    },
    blocking() { db.close(); },
  });
  return new ClientRepository(db);
}
