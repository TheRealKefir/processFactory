import { useEffect, useRef, useState } from 'react';
import type { ProjectDocument } from '../../types/domain';
import type { ClientStores } from '../../app/types';
import { Dialog } from '../../components/Dialog';

const connectionRequired = 'Для создания, импорта и удаления командных проектов подключитесь к сети и восстановите сессию.';

export function ProjectsScreen({ stores, onOpen, onCreate, onImport, onLogout }: {
  stores: ClientStores;
  onOpen: (project: ProjectDocument) => void;
  onCreate: (name: string) => Promise<void>;
  onImport: () => void;
  onLogout: () => void;
}) {
  const auth = stores.useAuthStore();
  const local = stores.useProjectStore();
  const [remote, setRemote] = useState<{ id: string; name: string; sheets_count?: number; updated_at: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('Новый процесс');
  const [dialog, setDialog] = useState(false);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const listRequest = useRef(0);
  const [deleting, setDeleting] = useState<ProjectDocument | null>(null);
  const guest = auth.status === 'guest';
  const serverAvailable = auth.status === 'authenticated' && local.online;
  const offlineTeam = !guest && !serverAvailable;
  const checker = auth.user?.role === 'checker';
  const canCreate = !checker && (guest || serverAvailable);
  const canDelete = guest || (serverAvailable && auth.user?.role === 'leader');

  async function load() {
    const request = ++listRequest.current;
    const owner = auth.ownerKey;
    if (!serverAvailable) { setLoading(false); setError(''); return; }
    const isCurrent = () => {
      const current = stores.useAuthStore.getState();
      return request === listRequest.current && current.ownerKey === owner
        && current.status === 'authenticated' && stores.useProjectStore.getState().online;
    };
    setLoading(true); setError('');
    try {
      const response = await stores.api.listProjects({ limit: 100 });
      if (isCurrent()) setRemote(response.items);
    } catch (caught) {
      if (isCurrent()) setError(caught instanceof Error ? caught.message : 'Не удалось загрузить проекты.');
    } finally { if (isCurrent()) setLoading(false); }
  }
  useEffect(() => {
    setRemote([]); void load();
    return () => { listRequest.current++; };
  }, [auth.ownerKey, serverAvailable]);

  async function createProject() {
    if (creatingRef.current) return;
    if (!canCreate) { setError(checker ? 'Редактирование недоступно в режиме просмотра.' : connectionRequired); return; }
    creatingRef.current = true;
    setCreating(true); setError('');
    try {
      await onCreate(name);
      setDialog(false);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось создать проект.'); }
    finally { creatingRef.current = false; setCreating(false); }
  }

  const projects = new Map((serverAvailable ? remote : []).map(project => [project.id, project]));
  Object.values(local.projects).forEach(project => projects.set(project.id, {
    id: project.id, name: project.name, sheets_count: project.sheets.length, updated_at: project.updatedAt,
  }));
  const showCreate = () => { setError(''); setDialog(true); };
  const showError = error ? <p role="alert" className="error-text">{error}</p> : null;
  const deleteProject = async () => {
    if (!deleting) return;
    const current = stores.useAuthStore.getState();
    const online = stores.useProjectStore.getState().online;
    if (current.status !== 'guest' && (current.status !== 'authenticated' || !online)) throw new Error(connectionRequired);
    if (current.status !== 'guest' && current.user?.role !== 'leader') throw new Error('Удаление доступно руководителю команды.');
    if (current.status === 'authenticated') await stores.api.deleteProject(deleting.id);
    if (stores.useAuthStore.getState().ownerKey !== current.ownerKey) return;
    await stores.useProjectStore.getState().removeProject(deleting.id);
    setRemote(before => before.filter(project => project.id !== deleting.id));
    setDeleting(null);
  };

  return <main className="projects-page">
    <header className="projects-heading"><div><p className="muted">{guest ? 'Гостевой режим' : auth.user?.team_title}</p><h1>Проекты производства</h1></div>
      <div className="actions"><button onClick={onLogout}>Выйти</button><button disabled={!canCreate} onClick={onImport}>Импорт JSON</button><button className="primary" disabled={!canCreate} onClick={showCreate}>Новый проект</button></div>
    </header>
    {offlineTeam && <div className="notice" role="status"><strong>Офлайн · локальная копия</strong><p>Сохранённые проекты доступны в этом браузере. {connectionRequired}</p></div>}
    {checker && <p className="notice">Только просмотр и приёмка. Изменение проектов доступно другим ролям команды.</p>}
    {error && !dialog && !deleting && <div className="notice danger" role="alert">{error} <button disabled={!serverAvailable} onClick={() => void load()}>Повторить</button></div>}
    {local.loading || loading ? <p role="status">Загружаем проекты…</p> : null}
    {projects.size ? <div className="table-scroll"><table><caption className="sr-only">Доступные проекты</caption><thead><tr><th>Проект</th><th>Листов</th><th>Изменён</th><th>Хранение</th><th>Действия</th></tr></thead><tbody>{[...projects.values()].map(project => <tr key={project.id}>
      <td><button className="link-button" onClick={() => {
        const document = local.projects[project.id];
        if (document) onOpen(document);
        else if (serverAvailable) void stores.api.getProject(project.id).then(onOpen).catch(caught => setError(caught.message));
      }}>{project.name}</button></td>
      <td>{project.sheets_count ?? '—'}</td><td>{new Date(project.updated_at).toLocaleString('ru-RU')}</td>
      <td>{guest ? 'В этом браузере' : local.projects[project.id]?.syncMetadata?.syncState === 'conflict' ? 'Конфликт' : offlineTeam ? 'Локальная копия' : 'Команда и локальная копия'}</td>
      <td><button disabled={!canDelete} title={!canDelete ? offlineTeam ? connectionRequired : 'Удаление доступно руководителю команды' : undefined} onClick={() => {
        setError('');
        const document = local.projects[project.id];
        if (document) setDeleting(document);
        else if (serverAvailable) void stores.api.getProject(project.id).then(setDeleting).catch(caught => setError(caught.message));
      }}>Удалить</button></td>
    </tr>)}</tbody></table></div> : <section className="empty-state"><h2>{offlineTeam ? 'Нет сохранённых проектов' : 'Проектов пока нет'}</h2><p>{offlineTeam ? 'Подключитесь к сети и откройте проект команды, чтобы сохранить его на этом устройстве.' : 'Создайте чистую схему или импортируйте ранее сохранённый JSON.'}</p><button className="primary" disabled={!canCreate} onClick={showCreate}>Создать проект</button></section>}
    {dialog && <Dialog title="Новый проект" busy={creating} onClose={() => { if (!creatingRef.current) setDialog(false); }}><form onSubmit={event => {
      event.preventDefault();
      void createProject();
    }}><label className="field">Название проекта<input value={name} required maxLength={200} disabled={creating} onChange={event => setName(event.target.value)} /></label><p className="muted">Стартовая схема содержит склад, операцию и выпуск. Запас склада задайте явно в свойствах.</p>{showError}<button className="primary" disabled={!canCreate || creating}>Создать</button></form></Dialog>}
    {deleting && <Dialog title="Удалить проект?" onClose={() => setDeleting(null)}><p>Проект «{deleting.name}» и его данные будут удалены.</p>{showError}<div className="actions"><button onClick={() => setDeleting(null)}>Отмена</button><button className="danger-button" onClick={() => void deleteProject().catch(caught => setError(caught.message))}>Удалить проект</button></div></Dialog>}
  </main>;
}
