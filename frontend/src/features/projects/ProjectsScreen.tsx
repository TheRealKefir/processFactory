import { useEffect, useRef, useState } from 'react';
import type { ProjectListItemDto } from '../../api/dto';
import type { ProjectDocument } from '../../types/domain';
import type { ClientStores } from '../../app/types';
import { Dialog } from '../../components/Dialog';
import './projects.css';

const connectionRequired = 'Для создания, импорта и удаления командных проектов подключитесь к сети и восстановите сессию.';
type ProjectRow = Pick<ProjectListItemDto, 'id' | 'name' | 'updated_at'> & { sheets_count?: number };

export function ProjectsScreen({ stores, onOpen, onCreate, onImport, onLogout }: {
  stores: ClientStores;
  onOpen: (project: ProjectDocument) => void;
  onCreate: (name: string) => Promise<void>;
  onImport: () => void;
  onLogout: () => void;
}) {
  const auth = stores.useAuthStore(), local = stores.useProjectStore();
  const [remote, setRemote] = useState<{ owner: string | null; items: ProjectRow[] }>({ owner: null, items: [] });
  const [loading, setLoading] = useState(false), [error, setError] = useState('');
  const [search, setSearch] = useState(''), [sort, setSort] = useState('recent');
  const [name, setName] = useState('Новый процесс'), [dialog, setDialog] = useState(false);
  const [creating, setCreating] = useState(false), [deleting, setDeleting] = useState<ProjectDocument | null>(null);
  const [removing, setRemoving] = useState(false);
  const [pendingRows, setPendingRows] = useState<string[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const creatingRef = useRef(false), removingRef = useRef(false), rowLocks = useRef(new Map<string, symbol>());
  const [ownerVisit, setOwnerVisit] = useState(0);
  const listRequest = useRef(0), generation = useRef(0), alive = useRef(true);
  const guest = auth.status === 'guest', serverAvailable = auth.status === 'authenticated' && local.online;
  const offlineTeam = !guest && !serverAvailable, checker = auth.user?.role === 'checker';
  const canCreate = !checker && (guest || serverAvailable);
  const canDelete = guest || (serverAvailable && auth.user?.role === 'leader');
  const ownedProjects = local.ownerKey === auth.ownerKey ? local.projects : {};

  useEffect(() => {
    alive.current = true;
    const unsubscribe = stores.useAuthStore.subscribe((current, previous) => {
      if (current.ownerKey !== previous.ownerKey) {
        generation.current++; setOwnerVisit(visit => visit + 1);
        rowLocks.current.clear(); creatingRef.current = false; removingRef.current = false;
        setPendingRows([]); setCreating(false); setRemoving(false); setDialog(false); setDeleting(null);
      }
    });
    return () => { alive.current = false; generation.current++; unsubscribe(); };
  }, [stores]);
  const currentScope = (requireLocalOwner = true) => {
    const owner = stores.useAuthStore.getState().ownerKey, epoch = generation.current;
    return () => alive.current && epoch === generation.current
      && stores.useAuthStore.getState().ownerKey === owner
      && (!requireLocalOwner || stores.useProjectStore.getState().ownerKey === owner);
  };

  async function load() {
    const request = ++listRequest.current, owner = auth.ownerKey, current = currentScope(false);
    if (!serverAvailable) { setLoading(false); setError(''); return; }
    const isCurrent = () => current() && request === listRequest.current
      && stores.useAuthStore.getState().status === 'authenticated' && stores.useProjectStore.getState().online;
    setLoading(true); setError('');
    try {
      const response = await stores.api.listProjects({ limit: 100 });
      if (isCurrent()) setRemote({ owner, items: response.items });
    } catch (caught) { if (isCurrent()) setError(errorText(caught, 'Не удалось загрузить проекты.')); }
    finally { if (isCurrent()) setLoading(false); }
  }
  useEffect(() => {
    setRemote({ owner: auth.ownerKey, items: [] }); setRowErrors({}); setPendingRows([]);
    void load();
    return () => { listRequest.current++; };
  }, [auth.ownerKey, serverAvailable, ownerVisit]);
  useEffect(() => {
    setDialog(false); setDeleting(null); setSearch(''); rowLocks.current.clear();
  }, [auth.ownerKey]);

  async function createProject() {
    if (creatingRef.current) return;
    if (!canCreate) { setError(checker ? 'Редактирование недоступно в режиме просмотра.' : connectionRequired); return; }
    if (!name.trim()) { setError('Введите название проекта.'); return; }
    const current = currentScope();
    creatingRef.current = true; setCreating(true); setError('');
    try { await onCreate(name); if (current()) setDialog(false); }
    catch (caught) { if (current()) setError(errorText(caught, 'Не удалось создать проект.')); }
    finally { if (current()) { creatingRef.current = false; setCreating(false); } }
  }

  async function readProject(id: string, intent: 'open' | 'delete') {
    if (rowLocks.current.has(id)) return;
    const current = currentScope();
    const cached = ownedProjects[id];
    if (cached) { if (intent === 'open') onOpen(cached); else { setError(''); setDeleting(cached); } return; }
    if (!serverAvailable) { setRowErrors(before => ({ ...before, [id]: 'Подключитесь к сети, чтобы открыть проект без локальной копии.' })); return; }
    const token = Symbol(); rowLocks.current.set(id, token); setPendingRows(before => [...before, id]);
    setRowErrors(before => ({ ...before, [id]: '' }));
    try {
      const document = await stores.api.getProject(id);
      if (!current()) return;
      if (intent === 'open') onOpen(document);
      else { setError(''); setDeleting(document); }
    } catch (caught) { if (current()) setRowErrors(before => ({ ...before, [id]: errorText(caught, 'Не удалось открыть проект. Повторите открытие.') })); }
    finally {
      if (rowLocks.current.get(id) === token) rowLocks.current.delete(id);
      if (current()) setPendingRows(before => before.filter(value => value !== id));
    }
  }

  async function deleteProject() {
    if (!deleting || removingRef.current) return;
    const current = currentScope(), identity = stores.useAuthStore.getState(), state = stores.useProjectStore.getState();
    const owner = identity.ownerKey;
    if (identity.status !== 'guest' && (identity.status !== 'authenticated' || !state.online)) { setError(connectionRequired); return; }
    if (identity.status !== 'guest' && identity.user?.role !== 'leader') { setError('Удаление доступно руководителю команды.'); return; }
    const id = deleting.id;
    removingRef.current = true; setRemoving(true); setError('');
    try {
      if (identity.status === 'authenticated') await stores.api.deleteProject(id);
      if (!current()) {
        if (identity.status === 'authenticated' && owner) {
          const projectStore = stores.useProjectStore.getState();
          if (projectStore.ownerKey === owner) await projectStore.removeProject(id);
          else await stores.repository.deleteProject(owner, id);
        }
        return;
      }
      await stores.useProjectStore.getState().removeProject(id);
      if (!current()) return;
      setRemote(before => ({ ...before, items: before.items.filter(project => project.id !== id) })); setDeleting(null);
    } catch (caught) { if (current()) setError(errorText(caught, 'Не удалось удалить проект. Повторите попытку.')); }
    finally { if (current()) { removingRef.current = false; setRemoving(false); } }
  }

  const projects = new Map((serverAvailable && remote.owner === auth.ownerKey ? remote.items : []).map(project => [project.id, project]));
  Object.values(ownedProjects).forEach(project => projects.set(project.id, {
    id: project.id, name: project.name, sheets_count: project.sheets.length, updated_at: project.updatedAt,
  }));
  const query = search.trim().toLocaleLowerCase('ru-RU');
  const filtered = [...projects.values()].filter(project => project.name.toLocaleLowerCase('ru-RU').includes(query))
    .sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'ru') : Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const isLoading = local.loading || loading;
  const showCreate = () => { if (canCreate) { setError(''); setDialog(true); } };
  const showError = error ? <p role="alert" className="ui-error">{error}</p> : null;
  const deleteReason = offlineTeam ? 'Удаление командного проекта доступно после подключения к сети.' : 'Удаление доступно руководителю команды.';
  const storage = (id: string) => {
    if (guest) return 'В браузере';
    const metadata = ownedProjects[id]?.syncMetadata;
    if (metadata?.syncState === 'conflict') return 'Конфликт';
    if (metadata?.syncState === 'synced') return 'Синхронизировано';
    if (metadata?.syncState === 'pending' || metadata?.syncState === 'offline') return 'Ожидает сети';
    return ownedProjects[id] ? 'Локальная копия' : 'На сервере';
  };
  return <main className="projects-page">
    <header className="projects-heading">
      <div><h1 tabIndex={-1} data-workspace-heading>Проекты</h1><p className="ui-muted">{guest ? 'Локальная работа · проекты в этом браузере' : auth.user?.team_title}</p></div>
      <div className="actions projects-heading__actions">
        {projects.size > 0 && <><button type="button" disabled={!canCreate} onClick={onImport}>Импортировать файл</button><button type="button" className="ui-button ui-button--primary" disabled={!canCreate} onClick={showCreate}>Новый проект</button></>}
        <button className="ui-button ui-button--text" type="button" onClick={onLogout}>Выйти</button>
      </div>
    </header>
    {offlineTeam && <div className="ui-alert" role="status"><strong>Офлайн · локальная копия</strong><p>Сохранённые проекты доступны в этом браузере. {connectionRequired}</p></div>}
    {checker && <p className="ui-alert">Только просмотр и проверка. Изменение проектов доступно другим ролям команды.</p>}
    {error && !dialog && !deleting && <div className="ui-alert ui-alert--danger" role="alert">{error} <button disabled={!serverAvailable || loading} onClick={() => void load()}>Повторить</button></div>}
    {isLoading && <p role="status">Загружаем проекты…</p>}
    {projects.size > 0 ? <>
      <div className="projects-toolbar">
        <label className="field">Поиск в загруженных проектах<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label className="field">Сортировка проектов<select value={sort} onChange={event => setSort(event.target.value)}><option value="recent">Изменены недавно</option><option value="name">По названию</option></select></label>
      </div>
      {filtered.length ? <div className="projects-registry"><table><caption className="sr-only">Доступные проекты</caption>
        <thead><tr><th scope="col">Название</th><th scope="col">Листов</th><th scope="col">Изменён</th><th scope="col">Хранение</th><th scope="col"><span className="sr-only">Действия</span></th></tr></thead>
        <tbody>{filtered.map(project => {
          const pending = pendingRows.includes(project.id), status = storage(project.id);
          return <tr key={project.id} aria-busy={pending}>
            <td className="projects-name"><button className="link-button" disabled={pending} onClick={() => void readProject(project.id, 'open')}>{project.name}</button>
              {pending && <p role="status" className="ui-help">Открываем проект…</p>}
              {rowErrors[project.id] && <p role="alert" className="ui-error">{rowErrors[project.id]} <button type="button" onClick={() => void readProject(project.id, 'open')}>Повторить открытие</button></p>}
            </td>
            <td className="projects-count"><span className="projects-mobile-label">Листов: </span>{project.sheets_count ?? '—'}</td>
            <td className="projects-date"><time dateTime={project.updated_at} title={new Date(project.updated_at).toLocaleString('ru-RU')}>{new Date(project.updated_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })}</time></td>
            <td className="projects-storage"><span className={status === 'Конфликт' ? 'ui-status ui-status--warning' : 'ui-muted'}>{status}</span></td>
            <td className="projects-actions"><details className="ui-menu" onKeyDown={event => {
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); }
            }}><summary className="ui-button ui-button--icon" aria-label={`Действия проекта ${project.name}`}>⋯</summary>
              <div className="ui-menu__content projects-row-menu">
                <button type="button" className="ui-button ui-button--danger" aria-label={`Удалить проект ${project.name}`} disabled={!canDelete || pending} onClick={event => {
                  event.currentTarget.closest('details')?.removeAttribute('open'); void readProject(project.id, 'delete');
                }}>Удалить</button>
                {!canDelete && <p className="ui-help">{deleteReason}</p>}
              </div>
            </details></td>
          </tr>;
        })}</tbody>
      </table></div> : <section className="projects-no-results" aria-label="Результаты поиска"><h2>Ничего не найдено</h2><button className="ui-button ui-button--text" onClick={() => setSearch('')}>Сбросить поиск</button></section>}
    </> : !isLoading && !error && <section className="projects-empty">
      <h2 className="ui-heading-workspace">{offlineTeam ? 'Нет сохранённых проектов' : checker ? 'Нет доступных проектов' : 'Создайте первую модель процесса'}</h2>
      {offlineTeam ? <p>Подключитесь к сети и откройте проект команды, чтобы сохранить его на этом устройстве.</p> : checker ? <p>Когда команда создаст проект, он появится здесь. Вам доступен просмотр и проверка.</p> : <><p>Начните с простой схемы и уточняйте её по ходу работы.</p><p>Склад → Операция → Выпуск</p><p className="ui-muted">Начальный запас склада нужно задать в свойствах.</p></>}
      <div className="actions">
        {canCreate && <><button className="ui-button ui-button--primary" onClick={showCreate}>Создать проект</button><button className="ui-button ui-button--text" onClick={onImport}>Импортировать файл</button></>}
        {!guest && <button disabled={!serverAvailable || loading} onClick={() => void load()}>Обновить список</button>}
      </div>
      <p className="ui-help">{guest ? 'Проекты сохраняются в этом браузере. Экспортируйте файл для резервной копии и переноса.' : offlineTeam ? 'После восстановления соединения список обновится автоматически.' : 'Доступ определяется ролью в команде.'}</p>
    </section>}
    {dialog && <Dialog title="Новый проект" busy={creating} onClose={() => { if (!creatingRef.current) setDialog(false); }}>
      <form onSubmit={event => { event.preventDefault(); void createProject(); }} aria-busy={creating}>
        <label className="field">Название проекта<input value={name} required maxLength={200} disabled={creating} onChange={event => setName(event.target.value)} /></label>
        <p className="ui-muted">Стартовая схема содержит склад, операцию и выпуск. Запас склада задайте явно в свойствах.</p>
        {showError}<div className="ui-dialog__actions"><button type="button" disabled={creating} onClick={() => setDialog(false)}>Отмена</button><button className="ui-button ui-button--primary" disabled={!canCreate || creating}>{creating ? 'Создаём…' : 'Создать'}</button></div>
      </form>
    </Dialog>}
    {deleting && <Dialog title="Удалить проект?" busy={removing} onClose={() => { if (!removingRef.current) setDeleting(null); }}>
      <p>Проект «{deleting.name}» и его данные будут удалены.</p>{showError}
      <div className="ui-dialog__actions"><button disabled={removing} onClick={() => setDeleting(null)}>Отмена</button><button className="ui-button ui-button--danger" disabled={removing} onClick={() => void deleteProject()}>{removing ? 'Удаляем…' : 'Удалить проект'}</button></div>
    </Dialog>}
  </main>;
}
function errorText(caught: unknown, fallback: string) { return caught instanceof Error ? caught.message : fallback; }
