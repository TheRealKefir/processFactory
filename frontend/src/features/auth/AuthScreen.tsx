import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { ClientStores } from '../../app/types';
import './auth.css';

type Mode = 'login' | 'team' | 'join';
const headings: Record<Mode, string> = { login: 'Вход в команду', team: 'Создать команду', join: 'Присоединиться к команде' };
const labels: Record<Mode, string> = { login: 'Войти', team: 'Зарегистрировать команду', join: 'Присоединиться' };
const pendingLabels: Record<Mode, string> = { login: 'Входим…', team: 'Создаём команду…', join: 'Присоединяемся…' };
const modes = [['login', 'Войти'], ['team', 'Создать команду'], ['join', 'По приглашению']] as const;

export function AuthScreen({ stores }: { stores: ClientStores }) {
  const auth = stores.useAuthStore();
  const [mode, setMode] = useState<Mode>('login');
  const [login, setLogin] = useState(''), [password, setPassword] = useState('');
  const [code, setCode] = useState(''), [title, setTitle] = useState(''), [invite, setInvite] = useState('');
  const [error, setError] = useState(''), [pending, setPending] = useState(false);
  const lock = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => { form.current?.querySelector('input')?.focus(); }, []);
  const id = useId();
  const busy = pending || auth.status === 'loading';
  const changeMode = (next: Mode) => {
    if (lock.current || busy) return;
    setMode(next); setError('');
  };
  const navigateTabs = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (busy || lock.current) return;
    const next = event.key === 'ArrowRight' ? (index + 1) % modes.length
      : event.key === 'ArrowLeft' ? (index + modes.length - 1) % modes.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? modes.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    changeMode(modes[next]![0]); tabs.current[next]?.focus();
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (lock.current || auth.status === 'loading') return;
    lock.current = true; setPending(true); setError('');
    try {
      if (mode === 'login') await auth.login(login, password);
      else if (mode === 'join') await auth.join(invite, login, password);
      else await auth.createTeam(code, title, login, password);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось войти. Повторите попытку.');
    } finally { lock.current = false; setPending(false); }
  }
  async function enterLocal() {
    if (lock.current || busy) return;
    lock.current = true; setPending(true); setError('');
    try { await auth.enterGuest(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось открыть локальные проекты.'); }
    finally { lock.current = false; setPending(false); }
  }
  const message = error || auth.error?.message;
  return <main className="auth-layout">
    <section className="auth-intro">
      <h1>Конструктор производства</h1>
      <p>Соберите поток, проверьте выпуск и сравните варианты смены.</p>
      <ul><li>Схема и КПСЦ</li><li>Расчёт смены</li><li>Потери и улучшения</li></ul>
    </section>
    <section className="auth-form" aria-labelledby={`${id}-heading`}>
      <div className="ui-tabs auth-tabs" role="tablist" aria-label="Способ входа">
        {modes.map(([key, label], index) => <button key={key} ref={element => { tabs.current[index] = element; }}
          type="button" role="tab" id={`${id}-${key}-tab`} aria-controls={`${id}-panel`} aria-selected={mode === key}
          tabIndex={mode === key ? 0 : -1} disabled={busy} onClick={() => changeMode(key)} onKeyDown={event => navigateTabs(event, index)}>{label}</button>)}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${mode}-tab`}>
      <h2 id={`${id}-heading`} className="ui-heading-workspace">{headings[mode]}</h2>
      <form ref={form} onSubmit={event => void submit(event)} aria-busy={busy} aria-describedby={message ? `${id}-error` : undefined}>
        {mode === 'team' && <>
          <label className="field">Код команды<input required maxLength={64} value={code} disabled={busy} onChange={event => setCode(event.target.value)} autoComplete="off" /></label>
          <label className="field">Название команды<input required maxLength={200} value={title} disabled={busy} onChange={event => setTitle(event.target.value)} /></label>
        </>}
        {mode === 'join' && <label className="field">Код приглашения<input required value={invite} disabled={busy} onChange={event => setInvite(event.target.value)} autoComplete="off" /></label>}
        <label className="field">Логин команды<input required maxLength={64} value={login} disabled={busy} onChange={event => setLogin(event.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} /></label>
        <label className="field">Пароль<input type="password" required minLength={mode === 'login' ? 1 : 8} value={password} disabled={busy} onChange={event => setPassword(event.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>
        {message && <p id={`${id}-error`} role="alert" className="ui-error">{message}</p>}
        <button className="ui-button ui-button--primary auth-submit" disabled={busy}>{busy ? pendingLabels[mode] : labels[mode]}</button>
      </form>
      </div>
      <div className="auth-local">
        <button className="ui-button ui-button--secondary" type="button" disabled={busy} onClick={() => void enterLocal()}>Демо-режим без сервера (Гость)</button>
        <p className="ui-help">Проекты сохраняются в этом браузере. Экспортируйте файл для резервной копии и переноса.</p>
      </div>
      <p className="ui-help auth-privacy">Персональные данные (ФИО, email, телефон) не запрашиваются. Проекты команды изолированы от других команд.</p>
    </section>
  </main>;
}
