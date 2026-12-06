import { useEffect, useRef, useState } from 'react';
import type { ApiClient } from '../api/client';
import type { InviteDto, Role } from '../api/dto';
import { Dialog } from '../components/Dialog';
import './settings.css';

interface Props { api: ApiClient; teamId: string; onClose(): void }
const roleLabels: Record<Role, string> = { leader: 'Руководитель', analyst: 'Аналитик', developer: 'Разработчик', checker: 'Проверяющий' };
const message = (caught: unknown) => caught instanceof Error ? caught.message : 'Не удалось выполнить действие. Повторите попытку.';

function TeamWorkspace({ api, teamId, onClose }: Props) {
  const [items, setItems] = useState<InviteDto[]>([]), [role, setRole] = useState<Role>('analyst');
  const [code, setCode] = useState(''), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false);
  const lock = useRef(false), alive = useRef(true), request = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; request.current++; }; }, []);
  async function load() {
    const current = ++request.current;
    setLoading(true); setError('');
    try {
      const response = await api.listInvites(teamId);
      if (alive.current && current === request.current) { setItems(response.items); setLoaded(true); }
    } catch (caught) { if (alive.current && current === request.current) setError(message(caught)); }
    finally { if (alive.current && current === request.current) setLoading(false); }
  }
  useEffect(() => { void load(); }, [api, teamId]);
  async function mutate(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (caught) { if (alive.current) setError(message(caught)); }
    finally { lock.current = false; if (alive.current) setBusy(false); }
  }
  const create = () => void mutate(async () => {
    const result = await api.createInvite(teamId, role);
    if (!alive.current) return;
    setCode(result.invite_code); setNotice('Приглашение создано. Скопируйте код перед закрытием.');
    await load();
  });
  return <Dialog title="Команда и приглашения" onClose={onClose} wide busy={busy}>
    <p>Приглашение задаёт роль участника. Код показывается только один раз.</p>
    <form className="team-form" aria-busy={busy} onSubmit={event => { event.preventDefault(); create(); }}>
      <label className="field">Роль нового участника<select value={role} disabled={busy} onChange={event => setRole(event.target.value as Role)}>
        <option value="analyst">Аналитик</option><option value="developer">Разработчик</option><option value="checker">Проверяющий</option>
      </select></label>
      <button className="ui-button ui-button--primary" disabled={busy}>{busy ? 'Выполняем…' : 'Создать приглашение'}</button>
    </form>
    {code && <section className="ui-alert team-code" aria-label="Созданное приглашение">
      <label className="field">Одноразовый код<input readOnly value={code} onFocus={event => event.currentTarget.select()} /></label>
      <button type="button" onClick={() => {
        if (!navigator.clipboard) { setError('Выделите и скопируйте код из поля.'); return; }
        void navigator.clipboard.writeText(code).then(() => { if (alive.current) setNotice('Код скопирован.'); }).catch(() => { if (alive.current) setError('Выделите и скопируйте код из поля.'); });
      }}>Копировать</button>
    </section>}
    {error && <div className="ui-alert ui-alert--danger" role="alert">{error} <button type="button" disabled={loading || busy} onClick={() => void load()}>Повторить загрузку</button></div>}
    <p role="status" className="ui-save-state">{loading ? 'Загружаем приглашения…' : notice}</p>
    <h3 className="ui-heading-section team-heading">Приглашения</h3>
    {!loading && loaded && !items.length && <p>Приглашений пока нет</p>}
    {items.length > 0 && <ul className="team-invites">{items.map(item => <li key={item.id} className="team-invite">
      <div><strong>{roleLabels[item.role]}</strong><p>Использовано {item.used_count}/{item.max_uses}</p>
        <p className="ui-help">Действует до <time dateTime={item.expires_at}>{new Date(item.expires_at).toLocaleString('ru-RU')}</time></p>
        {item.revoked_at && <p className="ui-muted">Отозвано</p>}
      </div>
      <button type="button" disabled={busy || !!item.revoked_at} aria-label={`Отозвать приглашение: ${roleLabels[item.role]}, ${item.id}`} onClick={() => void mutate(async () => {
        await api.revokeInvite(teamId, item.id); if (!alive.current) return;
        setNotice('Приглашение отозвано.'); await load();
      })}>Отозвать</button>
    </li>)}</ul>}
  </Dialog>;
}

/** Each team visit owns its requests and its one-time invitation code. */
export function TeamDialog(props: Props) { return <TeamWorkspace key={props.teamId} {...props} />; }
