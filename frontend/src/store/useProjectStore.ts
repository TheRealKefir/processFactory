import { create } from 'zustand';
import { assertSupportedDocumentVersions, UnsupportedSchemaVersionError } from '../types/documentVersion';
import { ApiError } from '../api/client';
import { migrateProjectDocument, type LossCase8D, type ProcessSheet, type ProjectDocument, type SheetAnalysisResult, type SyncMetadata } from '../types/domain';
import { assertOwnership, sameSnapshotValue, type ClientRepository, type DraftRun, type LossGenerationMap, type OutboxOperation, type OwnerKey, type ProjectMutation, type ProjectSnapshot } from '../storage/indexedDb';
import { prepareHierarchyCommand } from '../hierarchy/commands';
import type { HierarchyCommandResult, HierarchyIntent } from '../hierarchy/types';
import { assertEditableHierarchy, SheetEditError, type DurableSheetSnapshot, type SheetEditScope } from './hierarchyEditing';

export interface ProjectGateway {
  getProject(id: string): Promise<ProjectDocument>;
  updateProject(project: ProjectDocument, expectedVersion: number, idempotencyKey?: string): Promise<ProjectDocument>;
  saveLoss(projectId: string, loss: LossCase8D, expectedVersion: number | null): Promise<LossCase8D>;
  deleteLoss(projectId: string, lossId: string): Promise<void>;
}
export type AnalyzeSheet = (sheet: ProcessSheet) => SheetAnalysisResult;
export type ConflictStrategy = 'server' | 'overwrite' | 'fork';
export type LossConflictView = {
  projectId: string; lossId: string; operationRevision: number; operationIdempotencyKey: string;
  local: LossCase8D; server: LossCase8D | null;
};
export type LossConflictDecision = { operationRevision: number; operationIdempotencyKey: string } & (
  | { strategy: 'server'; observedServerVersion: number | null }
  | { strategy: 'overwrite'; observedServerVersion: number }
  | { strategy: 'recreate'; observedServerVersion: null }
);
interface SheetHistory { undo: ProcessSheet[]; redo: ProcessSheet[]; expectedSheet: ProcessSheet }
export interface ProjectState {
  ownerKey: OwnerKey | null;
  projects: Record<string, ProjectDocument>;
  activeProjectId: string | null;
  outbox: OutboxOperation[];
  historyBySheetId: Record<string, SheetHistory>;
  analysisBySheetId: Record<string, SheetAnalysisResult>;
  loading: boolean;
  syncing: boolean;
  online: boolean;
  error: Error | null;
  initialize(ownerKey: OwnerKey): Promise<void>;
  clear(): void;
  waitForIdle(): Promise<void>;
  openProject(project: ProjectDocument): Promise<void>;
  editSheet(projectId: string, sheetId: string, update: (sheet: ProcessSheet) => void, scope?: SheetEditScope): Promise<void>;
  captureSheetEdit(projectId: string, sheetId: string): SheetEditScope;
  applyHierarchyCommand(scope: SheetEditScope, intent: HierarchyIntent, confirmedDissolveIds?: readonly string[]): Promise<HierarchyCommandResult>;
  readSheetSnapshot(scope: SheetEditScope): Promise<DurableSheetSnapshot>;
  saveDraftRun(scope: SheetEditScope, run: DraftRun, isCurrent?: () => boolean): Promise<void>;
  undo(projectId: string, sheetId: string): Promise<void>;
  redo(projectId: string, sheetId: string): Promise<void>;
  renameProject(projectId: string, name: string): Promise<void>;
  setActiveSheet(projectId: string, sheetId: string): Promise<void>;
  setCompareBaselineSheet(projectId: string, sheetId: string | null): Promise<void>;
  addSheet(projectId: string, sheet: ProcessSheet): Promise<void>;
  renameSheet(projectId: string, sheetId: string, name: string): Promise<void>;
  duplicateSheet(projectId: string, sheetId: string, newSheetId: string, name: string): Promise<void>;
  deleteSheet(projectId: string, sheetId: string): Promise<void>;
  removeProject(projectId: string): Promise<void>;
  saveLoss(projectId: string, loss: LossCase8D): Promise<void>;
  deleteLoss(projectId: string, lossId: string): Promise<void>;
  sync(): Promise<void>;
  setOnline(online: boolean): void;
  resolveConflict(projectId: string, strategy: ConflictStrategy, sheetId?: string): Promise<void>;
  loadLossConflict(projectId: string, lossId: string): Promise<LossConflictView>;
  resolveLossConflict(projectId: string, lossId: string, decision: LossConflictDecision): Promise<void>;
}
interface ProjectStoreOptions {
  repository: ClientRepository;
  api?: ProjectGateway;
  analyzeSheet?: AnalyzeSheet;
  now?: () => string;
  newId?: () => string;
  historyLimit?: number;
  canWrite?: () => boolean;
}
const historyKey = (projectId: string, sheetId: string) => JSON.stringify([projectId, sheetId]);
const revision = (project: ProjectDocument) => project.syncMetadata?.localRevision ?? 0;
const clone = <T>(value: T): T => structuredClone(value);
type LossOperation = Exclude<OutboxOperation, { kind: 'UPDATE_PROJECT' }>;
type StoreProjectSnapshot = { project: ProjectDocument; operations: OutboxOperation[]; lossGenerations: LossGenerationMap };
const lossOperations = (operations: OutboxOperation[]): LossOperation[] => operations.filter((op): op is LossOperation => op.kind !== 'UPDATE_PROJECT');
const sameOperation = (a: OutboxOperation, b: OutboxOperation) => a.key === b.key && a.kind === b.kind
  && a.localRevision === b.localRevision && a.idempotencyKey === b.idempotencyKey;
const lossGeneration = (generations: LossGenerationMap, lossId: string) => Object.hasOwn(generations, lossId) ? generations[lossId]! : 0;
function bumpLossGeneration(generations: LossGenerationMap, lossId: string): LossGenerationMap {
  const current = lossGeneration(generations, lossId);
  if (!Number.isSafeInteger(current) || current < 0 || current >= Number.MAX_SAFE_INTEGER) {
    throw new Error(`Не удалось сохранить поколение карточки «${lossId}».`);
  }
  return { ...generations, [lossId]: current + 1 };
}
function sameOperationResource(a: OutboxOperation, b: OutboxOperation): boolean {
  if (a.projectId !== b.projectId || a.kind !== b.kind) return false;
  if (a.kind === 'UPDATE_PROJECT') return true;
  return b.kind !== 'UPDATE_PROJECT' && a.lossId === b.lossId;
}
// Domain records are JSON data; canonical keys make this comparison insensitive
// to DTO property order while keeping all resource content in the comparison.
const lossFingerprint = (loss: LossCase8D | undefined) => JSON.stringify(loss, (_key, value: unknown) =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
function reconcileLosses(server: LossCase8D[], local: LossCase8D[], request: LossCase8D[],
  operations: OutboxOperation[], requestOperations: LossOperation[], requestGenerations: LossGenerationMap,
  currentGenerations: LossGenerationMap): LossCase8D[] {
  const remote = new Map(server.map(loss => [loss.id, loss])), durable = new Map(local.map(loss => [loss.id, loss]));
  const sent = new Map(request.map(loss => [loss.id, loss]));
  const pending = new Map(lossOperations(operations).map(op => [op.lossId, op]));
  const sentIds = new Set(requestOperations.map(op => op.lossId));
  const ids = new Set([...remote.keys(), ...durable.keys(), ...sent.keys(), ...pending.keys(), ...sentIds,
    ...Object.keys(requestGenerations), ...Object.keys(currentGenerations)]);
  const result: LossCase8D[] = [];
  for (const id of ids) {
    const op = pending.get(id), currentLoss = durable.get(id), responseLoss = remote.get(id);
    if (op?.kind === 'DELETE_LOSS') continue;
    let selected: LossCase8D | undefined;
    if (lossGeneration(currentGenerations, id) !== lossGeneration(requestGenerations, id)) {
      selected = op?.kind === 'SAVE_LOSS' ? op.loss : currentLoss;
    } else if (op?.kind === 'SAVE_LOSS') selected = op.loss;
    else if (sentIds.has(id) || lossFingerprint(currentLoss) !== lossFingerprint(sent.get(id))) selected = currentLoss;
    else if (currentLoss?.version !== undefined && responseLoss?.version !== undefined
      && responseLoss.version <= currentLoss.version) selected = currentLoss;
    else selected = responseLoss;
    if (selected) result.push(clone(selected));
  }
  return result;
}
function newLossTitle(sheet: ProcessSheet, id: string): string {
  const entities = [...sheet.nodes, ...sheet.groups], entity = entities.find(item => item.id === id);
  const edge = sheet.edges.find(item => item.id === id);
  if (!entity && !edge) throw new Error('Объект карточки больше не найден на листе. Выберите существующий узел, группу или связь.');
  const title = entity?.title ?? `${entities.find(item => item.id === edge!.from)?.title ?? 'Объект удалён'} → ${entities.find(item => item.id === edge!.to)?.title ?? 'Объект удалён'}`;
  const characters = Array.from(title);
  return characters.length > 200 ? characters.slice(0, 199).join('') + '…' : title;
}
function metadata(project: ProjectDocument, owner: OwnerKey): SyncMetadata {
  return project.syncMetadata ?? { localRevision: 0, serverVersion: owner === 'guest' ? null : project.version,
    syncState: owner === 'guest' ? 'offline' : 'synced', lastSyncedAt: null };
}
function lossConflict(operations: OutboxOperation[], projectId: string, lossId: string) {
  const operation = operations.find((item): item is Extract<OutboxOperation, { kind: 'SAVE_LOSS' }> =>
    item.projectId === projectId && item.kind === 'SAVE_LOSS' && item.lossId === lossId && item.status === 'conflict');
  if (!operation) throw new Error('Конфликт карточки больше не найден. Обновите список конфликтов.');
  return operation;
}
function checkedLossRevision(operations: OutboxOperation[], projectId: string, lossId: string, operationRevision: number, operationIdempotencyKey: string) {
  const operation = lossConflict(operations, projectId, lossId);
  if (operation.localRevision !== operationRevision || operation.idempotencyKey !== operationIdempotencyKey) {
    throw new Error('Карточка изменилась. Загрузите её снова и повторите выбор решения.');
  }
  return operation;
}

/** Независимый store factory: требуется один экземпляр на клиентский workspace. */
export function createProjectStore(options: ProjectStoreOptions) {
  const { repository, api, analyzeSheet } = options;
  const now = options.now ?? (() => new Date().toISOString());
  const newId = options.newId ?? (() => crypto.randomUUID());
  const historyLimit = options.historyLimit ?? 100;
  let generation = 0;
  let queue: Promise<unknown> = Promise.resolve();
  let syncFlight: Promise<void> | null = null;
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work);
    queue = result.catch(() => undefined);
    return result;
  };
  const store = create<ProjectState>()((set, get) => {
    const current = (owner: OwnerKey, epoch: number) => get().ownerKey === owner && generation === epoch;
    const publish = (owner: OwnerKey, epoch: number, snapshot: ProjectSnapshot) => {
      if (!current(owner, epoch) || !snapshot.project) return;
      const project = snapshot.project;
      assertSupportedDocumentVersions(project);
      set(state => ({ projects: { ...state.projects, [project.id]: project },
        outbox: [...state.outbox.filter(op => op.projectId !== project.id), ...snapshot.operations] }));
      if (analyzeSheet && get().activeProjectId === project.id) {
        try { set({ analysisBySheetId: Object.fromEntries(project.sheets.map(sheet => [sheet.id, analyzeSheet(clone(sheet))])) }); }
        catch (error) { set({ analysisBySheetId: {}, error: error instanceof Error ? error : new Error('Ошибка расчёта листа.') }); }
      }
    };
    const context = () => {
      const owner = get().ownerKey;
      if (!owner) throw new Error('Сначала откройте локальное хранилище.');
      return { owner, epoch: generation };
    };
    const requireWritable = () => {
      if (options.canWrite?.() === false) {
        throw new SheetEditError('SHEET_READ_ONLY', 'Редактирование недоступно в режиме просмотра.');
      }
    };
    const requireCurrent = (owner: OwnerKey, epoch: number) => {
      if (!current(owner, epoch)) throw new Error('Владелец или сеанс хранилища изменился. Откройте конфликт снова.');
    };
    const requireIdleSync = () => {
      if (syncFlight || get().syncing) throw new Error('Дождитесь завершения синхронизации и повторите выбор решения.');
    };
    const readServerLoss = async (owner: OwnerKey, epoch: number, id: string, lossId: string) => {
      if (!api) throw new Error('Сервер недоступен.');
      const server = migrateProjectDocument(await api.getProject(id)).document;
      requireCurrent(owner, epoch);
      assertSupportedDocumentVersions(server);
      assertOwnership(owner, server);
      if (server.id !== id) throw new Error('Сервер вернул другой проект.');
      const loss = server.losses.find(item => item.id === lossId) ?? null;
      if (loss && (!Number.isInteger(loss.version) || (loss.version ?? 0) <= 0)) {
        throw new Error('Сервер вернул некорректную версию карточки.');
      }
      return { server, loss };
    };
    const mutate = async (id: string, update: (snapshot: StoreProjectSnapshot, owner: OwnerKey) => ProjectMutation | undefined) => {
      const { owner, epoch } = context();
      return serialize(async () => {
        if (!current(owner, epoch)) return;
        const snapshot = await repository.mutate(owner, id, before => {
          if (!before.project) throw new Error('Проект не найден.');
          requireWritable();
          assertEditableHierarchy(before.project);
          const next = update({ project: before.project, operations: before.operations, lossGenerations: before.lossGenerations }, owner);
          if (next) assertEditableHierarchy(next.project);
          return next;
        });
        publish(owner, epoch, snapshot);
      });
    };
    const changed = (project: ProjectDocument, operations: OutboxOperation[], owner: OwnerKey): ProjectMutation => {
      assertSupportedDocumentVersions(project);
      const next = clone(project);
      const meta = metadata(next, owner);
      const localRevision = meta.localRevision + 1;
      const pending = [...operations];
      if (owner !== 'guest') {
        const key = `project:${project.id}`;
        const old = pending.find(op => op.key === key);
        const op: OutboxOperation = { key, ownerKey: owner, projectId: project.id, kind: 'UPDATE_PROJECT', localRevision,
          expectedServerVersion: old ? old.expectedServerVersion : meta.serverVersion,
          idempotencyKey: newId(), status: old?.status ?? 'pending',
          serverVersion: old?.serverVersion, serverUpdatedAt: old?.serverUpdatedAt };
        pending.splice(0, pending.length, ...pending.filter(item => item.key !== key), op);
      }
      next.syncMetadata = { ...meta, localRevision,
        syncState: pending.some(op => op.status === 'conflict') ? 'conflict' : owner === 'guest' || !get().online ? 'offline' : 'pending' };
      return { project: next, operations: pending };
    };
    const requireScopeOwner = (scope: SheetEditScope) => {
      if (get().ownerKey !== scope.ownerKey || generation !== scope.generation) {
        throw new SheetEditError('STALE_SHEET_EDIT', 'Владелец или сеанс изменился. Откройте действие снова.');
      }
    };
    const requireScopeRevision = (scope: SheetEditScope, project: ProjectDocument) => {
      requireScopeOwner(scope);
      if (scope.projectId !== project.id || scope.localRevision !== revision(project)
        || !project.sheets.some(sheet => sheet.id === scope.sheetId)) {
        throw new SheetEditError('STALE_SHEET_EDIT', 'Проект изменился после предварительного просмотра. Повторите действие.');
      }
    };
    const commitSheetEdit = async (projectId: string, sheetId: string,
      update: (sheet: ProcessSheet) => boolean, scope?: SheetEditScope) => {
      const key = historyKey(projectId, sheetId);
      const { owner: startingOwner, epoch } = context();
      if (scope) requireScopeOwner(scope);
      let nextHistory: SheetHistory | undefined;
      await mutate(projectId, ({ project, operations }, owner) => {
        if (scope) {
          requireScopeRevision(scope, project);
          if (scope.sheetId !== sheetId) throw new SheetEditError('STALE_SHEET_EDIT', 'Выбран другой лист. Повторите действие.');
        }
        const next = clone(project), sheet = next.sheets.find(item => item.id === sheetId);
        if (!sheet) throw new Error('Лист не найден.');
        const original = clone(sheet);
        if (!update(sheet)) return undefined;
        if (sheet.id !== sheetId) throw new Error('Нельзя изменить идентификатор листа.');
        const history = get().historyBySheetId[key];
        // Continue only the chain belonging to this complete sheet. A refreshed
        // store copy must not authorize replaying history over another writer.
        const undo = history && sameSnapshotValue(history.expectedSheet, original) ? history.undo : [];
        nextHistory = { undo: [...undo, original].slice(-historyLimit), redo: [], expectedSheet: clone(sheet) };
        return changed(next, operations, owner);
      });
      if (scope) requireScopeOwner(scope);
      if (nextHistory && current(startingOwner, epoch)) set(state => ({ historyBySheetId: { ...state.historyBySheetId, [key]: nextHistory! } }));
    };
    const historyAction = async (projectId: string, sheetId: string, direction: 'undo' | 'redo') => {
      const { owner: startingOwner, epoch } = context();
      const key = historyKey(projectId, sheetId);
      let nextHistory: SheetHistory | undefined;
      await mutate(projectId, ({ project, operations }, owner) => {
        const history = get().historyBySheetId[key];
        const target = history?.[direction].at(-1);
        const sheet = project.sheets.find(item => item.id === sheetId);
        if (!target || !history) return undefined;
        if (!sheet || !sameSnapshotValue(history.expectedSheet, sheet)) {
          throw new SheetEditError('STALE_SHEET_EDIT', 'Лист изменился после локальной правки. Отмена или повтор этой истории недоступны.');
        }
        nextHistory = { ...(direction === 'undo' ? { undo: history.undo.slice(0, -1), redo: [...history.redo, clone(sheet)] }
          : { undo: [...history.undo, clone(sheet)], redo: history.redo.slice(0, -1) }), expectedSheet: clone(target) };
        const next = clone(project); next.sheets = next.sheets.map(item => item.id === sheetId ? clone(target) : item);
        return changed(next, operations, owner);
      });
      if (nextHistory && current(startingOwner, epoch)) set(state => ({ historyBySheetId: { ...state.historyBySheetId, [key]: nextHistory! } }));
    };
    return {
      ownerKey: null, projects: {}, activeProjectId: null, outbox: [], historyBySheetId: {}, analysisBySheetId: {},
      loading: false, syncing: false, online: true, error: null,
      clear: () => {
        generation++; syncFlight = null;
        set({ ownerKey: null, projects: {}, outbox: [], activeProjectId: null, historyBySheetId: {}, analysisBySheetId: {}, loading: false, syncing: false, error: null });
      },
      waitForIdle: () => queue.then(() => undefined),
      initialize: async owner => {
        const epoch = ++generation;
        syncFlight = null;
        set({ ownerKey: owner, projects: {}, outbox: [], activeProjectId: null, historyBySheetId: {},
          analysisBySheetId: {}, error: null, syncing: false, loading: true, online: true });
        try {
          const snapshot = await serialize(() => repository.loadOwner(owner));
          if (!current(owner, epoch)) return;
          snapshot.projects.forEach(assertSupportedDocumentVersions);
          set({ projects: Object.fromEntries(snapshot.projects.map(project => [project.id, project])), outbox: snapshot.outbox,
            activeProjectId: snapshot.projects[0]?.id ?? null, loading: false });
          const active = snapshot.projects[0];
          if (active) publish(owner, epoch, { project: active, operations: snapshot.outbox.filter(op => op.projectId === active.id),
            lossGenerations: snapshot.lossGenerations[active.id] ?? {} });
        } catch (error) {
          if (current(owner, epoch)) set({ loading: false, error: error instanceof Error ? error : new Error('Не удалось открыть хранилище.') });
          throw error;
        }
      },
      openProject: async project => {
        const { owner, epoch } = context(); assertSupportedDocumentVersions(project); assertOwnership(owner, project);
        await serialize(async () => {
          if (!current(owner, epoch)) return;
          const snapshot = await repository.mutate(owner, project.id, before => {
            if (before.operations.length) return undefined;
            const next = clone(project); next.syncMetadata = { ...metadata(next, owner),
              localRevision: before.project ? Math.max(revision(before.project) + 1, revision(next)) : revision(next) };
            return { project: next, operations: [] };
          });
          if (current(owner, epoch)) set({ activeProjectId: project.id, historyBySheetId: {}, analysisBySheetId: {} });
          publish(owner, epoch, snapshot);
        });
      },
      editSheet: (projectId, sheetId, update, scope) => commitSheetEdit(projectId, sheetId, sheet => { update(sheet); return true; }, scope && { ...scope }),
      captureSheetEdit: (projectId, sheetId) => {
        const { owner, epoch } = context(), project = get().projects[projectId];
        if (!project?.sheets.some(sheet => sheet.id === sheetId)) throw new Error('Лист не найден.');
        return Object.freeze({ ownerKey: owner, generation: epoch, projectId, sheetId, localRevision: revision(project) });
      },
      applyHierarchyCommand: async (scope, intent, confirmedDissolveIds) => {
        const expected = { ...scope }, submitted = clone(intent), confirmed = clone(confirmedDissolveIds);
        let result: HierarchyCommandResult = { status: 'noop' };
        await commitSheetEdit(expected.projectId, expected.sheetId, sheet => {
          result = prepareHierarchyCommand(sheet, submitted, confirmed);
          if (result.status !== 'ready') return false;
          if (result.plan.patch.kind === 'remove') delete sheet.hierarchy;
          else sheet.hierarchy = result.plan.patch.hierarchy;
          return true;
        }, expected);
        return result;
      },
      readSheetSnapshot: async scope => {
        const expected = { ...scope };
        requireScopeOwner(expected);
        return serialize(async () => {
          requireScopeOwner(expected);
          const snapshot = await repository.mutate(expected.ownerKey, expected.projectId, before => {
            if (!before.project) throw new SheetEditError('STALE_SHEET_EDIT', 'Проект больше не найден.');
            requireScopeRevision(expected, before.project);
            assertEditableHierarchy(before.project);
            return undefined;
          });
          requireScopeOwner(expected);
          const project = snapshot.project!;
          return { projectVersion: project.version, localRevision: revision(project),
            sheet: clone(project.sheets.find(sheet => sheet.id === expected.sheetId)!) };
        });
      },
      saveDraftRun: async (scope, run, isCurrent) => {
        const expected = { ...scope }, submitted = clone(run);
        requireScopeOwner(expected);
        if (submitted.projectId !== expected.projectId || submitted.sheetId !== expected.sheetId) {
          throw new SheetEditError('STALE_SHEET_EDIT', 'Снимок относится к другому проекту или листу.');
        }
        await serialize(async () => {
          requireScopeOwner(expected);
          await repository.putDraftRun(expected.ownerKey, submitted, expected.localRevision,
            () => current(expected.ownerKey, expected.generation) && (isCurrent?.() ?? true));
          requireScopeOwner(expected);
        });
      },
      undo: (projectId, sheetId) => historyAction(projectId, sheetId, 'undo'),
      redo: (projectId, sheetId) => historyAction(projectId, sheetId, 'redo'),
      renameProject: (id, name) => mutate(id, ({ project, operations }, owner) => changed({ ...project, name }, operations, owner)),
      setActiveSheet: (id, sheetId) => mutate(id, ({ project, operations }, owner) => {
        if (!project.sheets.some(sheet => sheet.id === sheetId)) throw new Error('Лист не найден.');
        return changed({ ...project, activeSheetId: sheetId }, operations, owner);
      }),
      setCompareBaselineSheet: (id, sheetId) => mutate(id, ({ project, operations }, owner) => {
        if (sheetId !== null && !project.sheets.some(sheet => sheet.id === sheetId)) throw new Error('Лист не найден.');
        return changed({ ...project, compareBaselineSheetId: sheetId }, operations, owner);
      }),
      addSheet: (id, sheet) => mutate(id, ({ project, operations }, owner) => {
        if (project.sheets.some(item => item.id === sheet.id) || project.sheets.length >= 30) throw new Error('Нельзя добавить лист: дубликат или достигнут лимит.');
        return changed({ ...project, sheets: [...project.sheets, clone(sheet)], activeSheetId: sheet.id }, operations, owner);
      }),
      renameSheet: (id, sheetId, name) => get().editSheet(id, sheetId, sheet => { sheet.name = name; }),
      duplicateSheet: (id, sheetId, newSheetId, name) => mutate(id, ({ project, operations }, owner) => {
        const source = project.sheets.find(sheet => sheet.id === sheetId);
        if (!source || project.sheets.some(sheet => sheet.id === newSheetId) || project.sheets.length >= 30) throw new Error('Нельзя скопировать лист.');
        const copy = { ...clone(source), id: newSheetId, name };
        copy.nodes = copy.nodes.map(node => node.refSheetId === sheetId ? { ...node, refSheetId: newSheetId } : node);
        return changed({ ...project, sheets: [...project.sheets, copy], activeSheetId: newSheetId }, operations, owner);
      }),
      deleteSheet: (id, sheetId) => mutate(id, ({ project, operations }, owner) => {
        if (project.sheets.length <= 1 || !project.sheets.some(sheet => sheet.id === sheetId)) throw new Error('Нельзя удалить единственный или отсутствующий лист.');
        // Legacy tombstones have no sheet identity; keep all parent sheets until acknowledgement.
        if (operations.some(operation => operation.kind === 'DELETE_LOSS')) {
          throw new Error('Дождитесь синхронизации удаления карточек потерь перед удалением листа.');
        }
        if (project.losses.some(loss => loss.sheetId === sheetId) || project.sheets.some(sheet => sheet.id !== sheetId
          && sheet.nodes.some(node => node.refSheetId === sheetId))) throw new Error('Сначала удалите карточки потерь и ссылки на этот лист.');
        const sheets = project.sheets.filter(sheet => sheet.id !== sheetId);
        return changed({ ...project, sheets,
          activeSheetId: project.activeSheetId === sheetId ? sheets[0]!.id : project.activeSheetId,
          compareBaselineSheetId: project.compareBaselineSheetId === sheetId ? null : project.compareBaselineSheetId }, operations, owner);
      }),
      removeProject: async id => {
        const { owner, epoch } = context();
        await serialize(async () => {
          if (!current(owner, epoch)) return;
          await repository.deleteProject(owner, id);
          if (!current(owner, epoch)) return;
          const snapshot = await repository.loadOwner(owner);
          if (!current(owner, epoch)) return;
          set({ projects: Object.fromEntries(snapshot.projects.map(project => [project.id, project])), outbox: snapshot.outbox,
            activeProjectId: get().activeProjectId === id ? snapshot.projects[0]?.id ?? null : get().activeProjectId,
            historyBySheetId: {}, analysisBySheetId: {}, error: null });
          const active = snapshot.projects.find(project => project.id === get().activeProjectId);
          if (active) publish(owner, epoch, { project: active, operations: snapshot.outbox.filter(op => op.projectId === active.id),
            lossGenerations: snapshot.lossGenerations[active.id] ?? {} });
        });
      },
      saveLoss: (id, loss) => mutate(id, ({ project, operations, lossGenerations }, owner) => {
        const sheet = project.sheets.find(item => item.id === loss.sheetId);
        if (!sheet) throw new Error('Лист карточки не найден.');
        const existing = project.losses.find(item => item.id === loss.id);
        // Derive new-card identity text from this atomic, current graph snapshot.
        // Journal edits keep working when an existing card's target was removed.
        const savedLoss = existing ? clone(loss) : { ...clone(loss), nodeTitle: newLossTitle(sheet, loss.nodeOrEdgeId) };
        const next = clone(project); const meta = metadata(project, owner); const localRevision = meta.localRevision + 1;
        const key = `loss:${id}:${loss.id}`; const old = operations.find(op => op.key === key);
        next.losses = [...next.losses.filter(item => item.id !== loss.id), savedLoss];
        const pending = operations.filter(op => op.key !== key);
        if (owner !== 'guest') pending.push({ key, ownerKey: owner, projectId: id, kind: 'SAVE_LOSS', lossId: loss.id, loss: clone(savedLoss),
          localRevision, expectedServerVersion: old ? old.expectedServerVersion : existing?.version ?? null,
          submitted: old ? old.submitted : false,
          idempotencyKey: newId(), status: old?.status ?? 'pending', serverVersion: old?.serverVersion });
        next.syncMetadata = { ...meta, localRevision, syncState: pending.some(op => op.status === 'conflict') ? 'conflict' : owner === 'guest' || !get().online ? 'offline' : 'pending' };
        return { project: next, operations: pending, lossGenerations: bumpLossGeneration(lossGenerations, loss.id) };
      }),
      deleteLoss: (id, lossId) => mutate(id, ({ project, operations, lossGenerations }, owner) => {
        const meta = metadata(project, owner); const localRevision = meta.localRevision + 1;
        const key = `loss:${id}:${lossId}`; const old = operations.find(op => op.key === key);
        const existing = project.losses.find(item => item.id === lossId);
        const pending = operations.filter(op => op.key !== key);
        // Missing metadata on older outbox records means submission is unknown.
        const neverSubmitted = old?.kind === 'SAVE_LOSS' && old.expectedServerVersion === null && old.submitted === false;
        if (owner !== 'guest' && (existing?.version || (old && !neverSubmitted))) pending.push({ key, ownerKey: owner, projectId: id, kind: 'DELETE_LOSS', lossId,
          localRevision, expectedServerVersion: old ? old.expectedServerVersion : existing?.version ?? null,
          submitted: old?.submitted,
          idempotencyKey: newId(), status: 'pending' });
        return { project: { ...project, losses: project.losses.filter(loss => loss.id !== lossId),
          syncMetadata: { ...meta, localRevision, syncState: pending.some(op => op.status === 'conflict') ? 'conflict'
            : owner === 'guest' || !get().online ? 'offline' : pending.length ? 'pending' : 'synced' } }, operations: pending,
          lossGenerations: bumpLossGeneration(lossGenerations, lossId) };
      }),
      setOnline: online => set({ online }),
      sync: async () => {
        const { owner, epoch } = context();
        if (owner === 'guest' || !api) return;
        if (syncFlight) return syncFlight;
        const flight = (async () => {
          set({ syncing: true, error: null });
          const queued = await serialize(() => repository.loadOwner(owner));
          for (const queuedOp of queued.outbox) {
            if (!current(owner, epoch)) return;
            let prepared: ProjectSnapshot | null;
            try {
              prepared = await serialize(async () => {
                if (!current(owner, epoch)) return null;
                return repository.mutate(owner, queuedOp.projectId, before => {
                  const op = before.operations.find(item => item.key === queuedOp.key);
                  if (!before.project || !op || op.status === 'conflict') return undefined;
                  assertEditableHierarchy(before.project);
                  if (op.kind !== 'SAVE_LOSS' || op.expectedServerVersion !== null || op.submitted === true) return undefined;
                  // Persist before POST: a lost response must survive reload as an ambiguous create.
                  return { project: before.project, operations: before.operations.map(item => item.key === op.key
                    ? { ...item, submitted: true } : item) };
                });
              });
            } catch (error) {
              if (!current(owner, epoch)) return;
              set({ error: error instanceof Error ? error : new Error('Ошибка подготовки синхронизации.') });
              break;
            }
            if (!current(owner, epoch)) return;
            if (!prepared) continue;
            const op = prepared.operations.find(item => item.key === queuedOp.key);
            const project = prepared.project;
            if (!op || op.status === 'conflict' || !project) continue;
            const requestLosses = clone(project.losses), requestLossOps = clone(lossOperations(prepared.operations));
            const requestLossGenerations = clone(prepared.lossGenerations);
            publish(owner, epoch, prepared);
            try {
              let responseProject: ProjectDocument | undefined;
              let responseLoss: LossCase8D | undefined;
              if (op.kind === 'UPDATE_PROJECT') {
                if (op.expectedServerVersion === null) throw new Error('Сначала создайте проект на сервере.');
                responseProject = migrateProjectDocument(await api.updateProject(clone(project), op.expectedServerVersion, op.idempotencyKey)).document;
                assertSupportedDocumentVersions(responseProject);
                assertOwnership(owner, responseProject);
                if (responseProject.id !== project.id) throw new Error('Сервер вернул другой проект.');
              } else if (op.kind === 'SAVE_LOSS') responseLoss = await api.saveLoss(op.projectId, clone(op.loss), op.expectedServerVersion);
              else {
                try { await api.deleteLoss(op.projectId, op.lossId); }
                catch (error) {
                  // A compensating deletion is complete when the uncertain create is absent.
                  if (!(error instanceof ApiError && error.kind === 'http' && error.status === 404)) throw error;
                }
              }
              if (!current(owner, epoch)) return;
              await serialize(async () => {
                if (!current(owner, epoch)) return;
                const snapshot = await repository.mutate(owner, project.id, before => {
                  if (!before.project) return undefined;
                  const currentOp = before.operations.find(item => item.key === op.key);
                  if (!currentOp) return undefined;
                  const unchanged = sameOperation(currentOp, op);
                  const mayRebase = !unchanged && currentOp.localRevision > op.localRevision && currentOp.status === 'pending'
                    && currentOp.expectedServerVersion === op.expectedServerVersion;
                  let operations = before.operations.filter(item => !unchanged || item.key !== op.key);
                  let next = clone(before.project);
                  if (responseProject) {
                    const base = metadata(before.project, owner).serverVersion;
                    if ((base === null || responseProject.version >= base) && responseProject.version >= next.version) {
                      if (revision(next) === revision(project) && unchanged) next = { ...clone(responseProject), syncMetadata: next.syncMetadata };
                      next.version = responseProject.version; next.updatedAt = responseProject.updatedAt;
                    }
                    next.losses = reconcileLosses(responseProject.losses, before.project.losses, requestLosses, before.operations, requestLossOps,
                      requestLossGenerations, before.lossGenerations);
                    if (currentOp.kind === 'UPDATE_PROJECT' && mayRebase && responseProject.version > (currentOp.expectedServerVersion ?? 0)) {
                      operations = operations.map(item => sameOperation(item, currentOp) ? { ...item, expectedServerVersion: responseProject!.version } : item);
                    }
                  }
                  if (responseLoss && op.kind === 'SAVE_LOSS') {
                    if (unchanged) next.losses = [...next.losses.filter(loss => loss.id !== op.lossId), responseLoss];
                    else if (mayRebase && responseLoss.version !== undefined && responseLoss.version > (currentOp.expectedServerVersion ?? 0)) {
                      operations = operations.map(item => sameOperation(item, currentOp)
                      ? { ...item, expectedServerVersion: responseLoss!.version ?? null } : item);
                    }
                  }
                  if (op.kind === 'DELETE_LOSS' && mayRebase) {
                    operations = operations.map(item => sameOperation(item, currentOp) && item.kind === 'SAVE_LOSS'
                      ? { ...item, expectedServerVersion: null, submitted: false } : item);
                  }
                  const meta = metadata(before.project, owner);
                  next.syncMetadata = { ...meta, serverVersion: responseProject ? Math.max(responseProject.version, meta.serverVersion ?? 0) : meta.serverVersion,
                    syncState: operations.some(item => item.status === 'conflict') ? 'conflict' : operations.length ? 'pending' : 'synced', lastSyncedAt: now() };
                  return { project: next, operations };
                });
                publish(owner, epoch, snapshot);
              });
              if (current(owner, epoch)) set({ online: true });
            } catch (error) {
              if (!current(owner, epoch)) return;
              if (error instanceof UnsupportedSchemaVersionError) { set({ error }); break; }
              const failure = error instanceof Error ? error : new Error('Ошибка синхронизации.');
              const apiFailure = failure instanceof ApiError ? failure : null;
              const isConflict = !!apiFailure && (apiFailure.kind === 'conflict'
                || (op.kind === 'SAVE_LOSS' && op.expectedServerVersion !== null && apiFailure.kind === 'http' && apiFailure.status === 404));
              const isOffline = failure instanceof ApiError && failure.kind === 'offline';
              let applied = false;
              await serialize(async () => {
                if (!current(owner, epoch)) return;
                const snapshot = await repository.mutate(owner, project.id, before => {
                  if (!before.project) return undefined;
                  const latest = before.operations.find(item => item.key === op.key);
                  if (!latest) return undefined;
                  const exact = sameOperation(latest, op);
                  if (exact && latest.status === 'conflict') return undefined;
                  const supersedes = isConflict && latest.status === 'pending' && sameOperationResource(latest, op)
                    && latest.localRevision > op.localRevision && latest.expectedServerVersion === op.expectedServerVersion;
                  if (!exact && !supersedes) return undefined;
                  applied = true;
                  const meta = metadata(before.project, owner);
                  const operations = before.operations.map(item => sameOperation(item, latest) && isConflict ? { ...item, status: 'conflict' as const,
                    serverVersion: apiFailure?.response.meta?.server_version, serverUpdatedAt: apiFailure?.response.meta?.server_updated_at } : item);
                  return { project: { ...before.project, syncMetadata: { ...meta,
                    syncState: operations.some(item => item.status === 'conflict') ? 'conflict' : isOffline ? 'offline' : meta.syncState,
                    ...(isConflict && latest.kind === 'UPDATE_PROJECT' ? { conflictServerVersion: apiFailure?.response.meta?.server_version,
                      conflictServerUpdatedAt: apiFailure?.response.meta?.server_updated_at } : {}) } }, operations };
                });
                publish(owner, epoch, snapshot);
              });
              if (applied && current(owner, epoch)) set({ error: failure, ...(isOffline ? { online: false } : {}) });
              if (!isConflict) break;
            }
          }
        })();
        syncFlight = flight;
        try { await flight; }
        finally { if (syncFlight === flight) syncFlight = null; if (current(owner, epoch)) set({ syncing: false }); }
      },
      loadLossConflict: async (id, lossId) => {
        const { owner, epoch } = context();
        const operation = lossConflict(get().outbox, id, lossId);
        const { loss } = await readServerLoss(owner, epoch, id, lossId);
        const snapshot = await serialize(async () => {
          requireCurrent(owner, epoch);
          return repository.loadOwner(owner);
        });
        requireCurrent(owner, epoch);
        const latest = checkedLossRevision(snapshot.outbox, id, lossId, operation.localRevision, operation.idempotencyKey);
        return { projectId: id, lossId, operationRevision: latest.localRevision, operationIdempotencyKey: latest.idempotencyKey,
          local: clone(latest.loss), server: clone(loss) };
      },
      resolveLossConflict: async (id, lossId, decision) => {
        requireIdleSync();
        requireWritable();
        const { owner, epoch } = context();
        checkedLossRevision(get().outbox, id, lossId, decision.operationRevision, decision.operationIdempotencyKey);
        const { server, loss } = await readServerLoss(owner, epoch, id, lossId);
        if ((loss?.version ?? null) !== decision.observedServerVersion) {
          throw new Error('Карточка на сервере изменилась. Загрузите её снова и повторите явный выбор.');
        }
        await serialize(async () => {
          requireCurrent(owner, epoch); requireIdleSync();
          const snapshot = await repository.mutate(owner, id, before => {
            requireCurrent(owner, epoch); requireIdleSync();
            requireWritable();
            if (!before.project) throw new Error('Проект больше не найден в локальном хранилище.');
            assertEditableHierarchy(before.project);
            const operation = checkedLossRevision(before.operations, id, lossId, decision.operationRevision, decision.operationIdempotencyKey);
            const next = clone(before.project), meta = metadata(before.project, owner);
            const localRevision = meta.localRevision + 1;
            let resolved: LossCase8D | null = loss ? clone(loss) : null;
            let replacement: OutboxOperation | null = null;
            if (decision.strategy !== 'server') {
              const { version: _version, updatedAt: _updatedAt, ...local } = clone(operation.loss);
              if (decision.strategy === 'overwrite') {
                if (!loss) throw new Error('Карточка удалена на сервере. Загрузите её снова и выберите восстановление.');
                if (local.sheetId !== loss.sheetId) throw new Error('Нельзя заменить карточку другого листа. Примите серверную карточку.');
                resolved = { ...local, version: loss.version, ...(loss.updatedAt ? { updatedAt: loss.updatedAt } : {}) };
              } else {
                if (loss) throw new Error('Карточка уже существует на сервере. Загрузите её снова и повторите выбор.');
                if (!server.sheets.some(sheet => sheet.id === local.sheetId)) {
                  throw new Error('Сначала синхронизируйте лист карточки с сервером, затем повторите восстановление.');
                }
                resolved = local;
              }
              const { serverVersion: _serverVersion, serverUpdatedAt: _serverUpdatedAt, ...pending } = operation;
              replacement = { ...pending, status: 'pending', localRevision, idempotencyKey: newId(), loss: clone(resolved),
                expectedServerVersion: loss?.version ?? null, ...(decision.strategy === 'recreate' ? { submitted: false } : {}) };
            }
            next.losses = next.losses.flatMap(item => item.id === lossId ? resolved ? [clone(resolved)] : [] : [item]);
            if (resolved && !next.losses.some(item => item.id === lossId)) next.losses.push(clone(resolved));
            const operations = before.operations.flatMap(item => item.key === operation.key ? replacement ? [replacement] : [] : [item]);
            next.syncMetadata = { ...meta, localRevision, syncState: operations.some(item => item.status === 'conflict') ? 'conflict'
              : owner === 'guest' || !get().online ? 'offline' : operations.length ? 'pending' : 'synced' };
            return { project: next, operations, lossGenerations: bumpLossGeneration(before.lossGenerations, lossId) };
          });
          publish(owner, epoch, snapshot);
          if (current(owner, epoch) && !get().outbox.some(item => item.status === 'conflict')) set({ error: null });
        });
      },
      resolveConflict: async (id, strategy, sheetId) => {
        if (!api) throw new Error('Сервер недоступен.');
        const { owner, epoch } = context();
        const requested = await serialize(() => repository.loadOwner(owner));
        requireCurrent(owner, epoch);
        const local = requested.projects.find(project => project.id === id);
        if (!local || !requested.outbox.some(op => op.projectId === id && op.kind === 'UPDATE_PROJECT' && op.status === 'conflict')) throw new Error('Конфликт проекта не найден.');
        const requestLossOps = lossOperations(requested.outbox.filter(op => op.projectId === id));
        const requestLossGenerations = clone(requested.lossGenerations[id] ?? {});
        const localRevision = revision(local);
        const server = migrateProjectDocument(await api.getProject(id)).document;
        if (!current(owner, epoch)) return;
        assertSupportedDocumentVersions(server);
        assertOwnership(owner, server);
        if (server.id !== id) throw new Error('Сервер вернул другой проект.');
        await mutate(id, ({ project, operations, lossGenerations }) => {
          if (revision(project) !== localRevision) throw new Error('Проект изменился. Повторите выбор решения конфликта.');
          let next: ProjectDocument;
          if (strategy === 'server') next = clone(server);
          else if (strategy === 'overwrite') next = { ...clone(project), version: server.version, updatedAt: server.updatedAt };
          else {
            const source = project.sheets.find(sheet => sheet.id === (sheetId ?? project.activeSheetId));
            if (!source || server.sheets.length >= 30) throw new Error('Нельзя создать копию листа.');
            const copy = { ...clone(source), id: newId(), name: `${source.name} (локальная копия)` };
            copy.nodes = copy.nodes.map(node => node.refSheetId === source.id ? { ...node, refSheetId: copy.id } : node);
            next = { ...clone(server), sheets: [...clone(server.sheets), copy], activeSheetId: copy.id };
          }
          const pending: OutboxOperation[] = operations.filter(op => op.kind !== 'UPDATE_PROJECT');
          next.losses = reconcileLosses(server.losses, project.losses, local.losses, pending, requestLossOps,
            requestLossGenerations, lossGenerations);
          const protectedLosses = new Set(lossOperations(operations).map(operation => operation.lossId));
          let nextLossGenerations = lossGenerations;
          for (const lossId of new Set([
            ...Object.keys(requestLossGenerations), ...Object.keys(lossGenerations),
            ...project.losses.map(loss => loss.id), ...server.losses.map(loss => loss.id), ...next.losses.map(loss => loss.id),
          ])) {
            if (!protectedLosses.has(lossId)) nextLossGenerations = bumpLossGeneration(nextLossGenerations, lossId);
          }
          if (strategy !== 'server') pending.push({ key: `project:${id}`, ownerKey: owner, projectId: id, kind: 'UPDATE_PROJECT',
            localRevision: localRevision + 1, expectedServerVersion: server.version, idempotencyKey: newId(), status: 'pending' });
          next.syncMetadata = { localRevision: localRevision + 1, serverVersion: server.version,
            syncState: pending.some(op => op.status === 'conflict') ? 'conflict' : pending.length ? 'pending' : 'synced', lastSyncedAt: now() };
          return { project: next, operations: pending, lossGenerations: nextLossGenerations };
        });
        if (current(owner, epoch)) set({ historyBySheetId: {},
          ...(!get().outbox.some(op => op.status === 'conflict') ? { error: null } : {}) });
      },
    };
  });
  return store;
}
