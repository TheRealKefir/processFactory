import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../components/Dialog';
import type { OutboxOperation, OwnerKey } from '../storage/indexedDb';
import type { ConflictStrategy, LossConflictDecision, LossConflictView } from '../store/useProjectStore';
import type { LossCase8D, ProjectDocument } from '../types/domain';
import type { ClientStores } from './types';
import './loss-conflicts.css';

type SaveOperation = Extract<OutboxOperation, { kind: 'SAVE_LOSS' }>;
type CardChoice = 'server' | 'overwrite' | 'recreate';
interface Props { stores: ClientStores; projectId: string; onClose(): void }
interface Actions {
  disabled: boolean;
  run(action: () => Promise<void>): Promise<boolean>;
  announce(message: string): void;
}
const errorText = (caught: unknown) => caught instanceof Error ? caught.message : 'Не удалось выполнить действие. Повторите после проверки соединения.';
const choiceLabel = (strategy: CardChoice, absent: boolean) => strategy === 'server'
  ? absent ? 'Принять удаление' : 'Принять серверную карточку'
  : strategy === 'recreate' ? 'Восстановить мою карточку' : 'Заменить серверную моей';

function LossVersion({ title, loss }: { title: string; loss: LossCase8D }) {
  return <section aria-label={title}><h4>{title}</h4><p className="loss-conflict-observation">{loss.observation}</p>
    <p className="muted">{loss.mudaType} · Версия: {loss.version ?? 'не отправлена'} · Время: {loss.updatedAt ?? 'не задано'}</p></section>;
}

function CardConflict({ stores, project, operation, actions }: { stores: ClientStores; project: ProjectDocument; operation: SaveOperation; actions: Actions }) {
  const [preview, setPreview] = useState<LossConflictView | null>(null);
  const [choice, setChoice] = useState<CardChoice | null>(null);
  const [error, setError] = useState(''), [stale, setStale] = useState(false), [loading, setLoading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const outdated = stale || Boolean(preview && (preview.operationRevision !== operation.localRevision || preview.operationIdempotencyKey !== operation.idempotencyKey));
  const load = () => void actions.run(async () => {
    setLoading(true); setChoice(null); setError('');
    try {
      const value = await stores.useProjectStore.getState().loadLossConflict(project.id, operation.lossId);
      if (mounted.current) { setPreview(value); setStale(false); }
    } catch (caught) { if (mounted.current) { setError(errorText(caught)); setStale(true); } }
    finally { if (mounted.current) setLoading(false); }
  });
  const resolve = () => void actions.run(async () => {
    if (!preview || !choice || outdated) return;
    const token = { operationRevision: preview.operationRevision, operationIdempotencyKey: preview.operationIdempotencyKey };
    let decision: LossConflictDecision;
    if (choice === 'server') decision = { ...token, strategy: 'server', observedServerVersion: preview.server?.version ?? null };
    else if (choice === 'overwrite' && preview.server?.version) decision = { ...token, strategy: 'overwrite', observedServerVersion: preview.server.version };
    else if (choice === 'recreate' && preview.server === null) decision = { ...token, strategy: 'recreate', observedServerVersion: null };
    else return;
    setError('');
    try {
      await stores.useProjectStore.getState().resolveLossConflict(project.id, operation.lossId, decision);
      actions.announce(choice === 'server' ? absent ? 'Принято серверное удаление карточки.' : 'Принята серверная карточка.' : 'Решение для карточки сохранено локально. Операция ожидает синхронизации.');
    }
    catch (caught) { if (mounted.current) { setError(errorText(caught)); setStale(true); setChoice(null); } }
  });
  const local = operation.loss;
  const sheetName = project.sheets.find(sheet => sheet.id === local.sheetId)?.name ?? 'Лист удалён';
  const absent = preview?.server === null;
  const choices: CardChoice[] = absent ? ['server', 'recreate'] : ['server', 'overwrite'];
  return <section aria-label={`Конфликт карточки ${operation.lossId}`} className="loss-conflict-card" aria-busy={loading}>
    <h3>{local.nodeTitle || 'Карточка потери'} · {sheetName}</h3><small className="muted">Карточка: {operation.lossId}</small>
    <div className="loss-conflict-versions">
      <LossVersion title="Локальная версия" loss={local} />
      {preview ? preview.server ? <LossVersion title="Серверная версия" loss={preview.server} /> : <section aria-label="Серверная версия"><h4>Серверная версия</h4><p>Карточка отсутствует в доступном серверном проекте.</p></section>
        : <div className="loss-conflict-placeholder"><h4>Серверная версия</h4><p>Загрузите актуальную карточку для сравнения. Локальная версия останется на устройстве.</p></div>}
    </div>
    <button type="button" disabled={actions.disabled} onClick={load}>{loading ? 'Загружаем…' : preview ? 'Обновить серверную карточку' : 'Загрузить серверную карточку'}</button>
    {loading && <p role="status">Загружаем актуальный вариант. Локальная карточка сохраняется.</p>}
    {error && <p role="alert" className="error-text">{error}</p>}
    {preview && <>
      {outdated && <p role="status">Выбор устарел. Обновите серверную карточку и выберите решение снова.</p>}
      <div className="actions">{choices.map(strategy => <button type="button" key={strategy} disabled={actions.disabled || outdated} onClick={() => setChoice(strategy)}>{choiceLabel(strategy, absent)}</button>)}</div>
      {choice && !outdated && <section aria-label="Подтверждение решения карточки" className="loss-conflict-confirmation">
        <h4>{choiceLabel(choice, absent)}?</h4><p>{choice === 'server' ? absent
          ? 'Локальная карточка и её несинхронизированные изменения будут удалены. Граф и другие карточки сохранятся.'
          : 'Локальный текст этой карточки будет заменён серверным вариантом. Граф и другие карточки сохранятся.'
          : choice === 'recreate' ? 'Локальная карточка с тем же ID будет поставлена в очередь создания. Она отправится при синхронизации.'
          : 'Локальный вариант этой карточки будет поставлен в очередь замены серверного. Отправка проверит актуальную версию; граф и другие карточки сохранятся.'}</p>
        <div className="actions"><button type="button" disabled={actions.disabled} onClick={resolve}>Подтвердить выбор</button><button type="button" disabled={actions.disabled} onClick={() => setChoice(null)}>Отмена выбора</button></div>
      </section>}
    </>}
  </section>;
}

function SyncWorkspace({ stores, projectId, ownerKey, onClose }: Props & { ownerKey: OwnerKey | null }) {
  const state = stores.useProjectStore(), auth = stores.useAuthStore();
  const project = state.ownerKey === ownerKey ? state.projects[projectId] : undefined;
  const operations = state.ownerKey === ownerKey ? state.outbox.filter(operation => operation.projectId === projectId) : [];
  const graphConflict = operations.some(operation => operation.kind === 'UPDATE_PROJECT' && operation.status === 'conflict');
  const lossConflicts = operations.filter((operation): operation is SaveOperation => operation.kind === 'SAVE_LOSS' && operation.status === 'conflict');
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [graphChoice, setGraphChoice] = useState<ConflictStrategy | null>(null);
  const lock = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const canWrite = auth.status === 'authenticated' && auth.ownerKey === ownerKey && state.ownerKey === ownerKey && auth.user?.role !== 'checker' && state.online;
  const disabled = !canWrite || state.syncing || busy;
  const run = async (action: () => Promise<void>): Promise<boolean> => {
    const latestAuth = stores.useAuthStore.getState(), latestState = stores.useProjectStore.getState();
    if (lock.current || latestState.syncing || latestState.ownerKey !== ownerKey || latestAuth.ownerKey !== ownerKey || latestAuth.status !== 'authenticated' || latestAuth.user?.role === 'checker' || !latestState.online) return false;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); return true; }
    catch (caught) { if (mounted.current) setError(errorText(caught)); return false; }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  const close = () => { if (!lock.current) onClose(); };
  const resolveGraph = () => void run(async () => {
    if (!graphChoice) return;
    try { await stores.useProjectStore.getState().resolveConflict(projectId, graphChoice); if (mounted.current) { setGraphChoice(null); setNotice('Решение для графа сохранено. Остальные конфликты требуют отдельного выбора.'); } }
    catch (caught) { if (mounted.current) setGraphChoice(null); throw caught; }
  });
  return <Dialog title="Синхронизация и сохранение" onClose={close} busy={busy || state.syncing} wide><div className="loss-conflicts" aria-busy={busy || state.syncing}>
    <p>Операций в очереди этого проекта: {operations.length}.</p><p>Данные локально сохраняются автоматически.</p>
    {(graphConflict || lossConflicts.length > 0) && <div className="ui-alert ui-alert--warning"><p>Нужна проверка двух версий. Экспортируйте локальный проект перед выбором решения.</p>
      <button type="button" disabled={!project} onClick={() => {
        if (!project || stores.useAuthStore.getState().ownerKey !== ownerKey || stores.useProjectStore.getState().ownerKey !== ownerKey) return;
        try {
          const document = structuredClone(project); delete document.syncMetadata;
          const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' });
          const url = URL.createObjectURL(blob), link = window.document.createElement('a');
          link.href = url; link.download = `${project.name.replace(/[^\p{L}\p{N}_-]/gu, '_')}-local.json`;
          link.click(); URL.revokeObjectURL(url);
        } catch (caught) { setError(errorText(caught)); }
      }}>Экспортировать локальную версию</button>
    </div>}
    {auth.user?.role === 'checker' ? <p>Только просмотр. Разрешать конфликты могут редактирующие роли команды.</p> : auth.status === 'guest' ? <p>Гостевой проект хранится в этом браузере.</p> : !canWrite && <p>Подключитесь к сети и восстановите сессию команды. Локальные изменения сохраняются.</p>}
    <p role="status" aria-live="polite">{busy ? 'Выполняем действие…' : state.syncing ? 'Синхронизируем…' : notice}</p>
    {error && <p role="alert" className="error-text">{error}</p>}
    {state.ownerKey === ownerKey && state.error && !error && <p className="error-text">{state.error.message}</p>}
    {graphConflict && <section aria-label="Конфликт графа и параметров"><h3>Граф и параметры проекта</h3>
      <p>Выберите вариант графа и параметров. Карточки с ожидающими отправки изменениями сохранятся и разрешаются отдельно.</p>
      <div className="actions">{([['server', 'Серверная версия'], ['overwrite', 'Перезаписать сервер'], ['fork', 'Создать копию листа']] as const).map(([strategy, label]) => <button type="button" key={strategy} disabled={disabled} onClick={() => setGraphChoice(strategy)}>{label}</button>)}</div>
      {graphChoice && <section aria-label="Подтверждение решения графа"><h4>Подтвердить изменение графа?</h4><p>{graphChoice === 'server' ? 'Локальный граф и параметры будут заменены серверными. Ожидающие отправки карточки сохранятся.' : graphChoice === 'overwrite' ? 'Локальный граф будет поставлен в очередь замены серверного графа.' : 'Текущий лист будет сохранён копией в серверном варианте проекта.'}</p><div className="actions"><button type="button" disabled={disabled} onClick={resolveGraph}>Подтвердить решение графа</button><button type="button" disabled={disabled} onClick={() => setGraphChoice(null)}>Отмена выбора графа</button></div></section>}
    </section>}
    {project && lossConflicts.map(operation => <CardConflict key={operation.key} stores={stores} project={project} operation={operation} actions={{ disabled, run, announce: message => { if (mounted.current) setNotice(message); } }} />)}
    {!graphConflict && !lossConflicts.length && <p>Конфликтов, требующих выбора, нет.</p>}
    <p className="muted">Синхронизация отправляет независимые операции в очереди. Конфликтные карточки и граф ждут вашего решения.</p>
    <button type="button" disabled={disabled} onClick={() => void run(async () => { await stores.useProjectStore.getState().sync(); if (mounted.current) setNotice('Проверьте очередь и сообщения синхронизации.'); })}>{state.syncing ? 'Синхронизируем…' : 'Синхронизировать сейчас'}</button>
  </div></Dialog>;
}

/** Every owner/project scope gets fresh previews and confirmation state. */
export function LossConflictDialog(props: Props) {
  const ownerKey = props.stores.useAuthStore(state => state.ownerKey);
  return <SyncWorkspace key={`${ownerKey}:${props.projectId}`} {...props} ownerKey={ownerKey} />;
}
