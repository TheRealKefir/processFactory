import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { AcceptanceCheckDto } from '../../api/dto';
import type { MetricsViewProps } from './types';
import { localAcceptance, num } from './model';
import { ErrorMessage, TableRegion } from './primitives';

type HistoryState = { status: 'loading' | 'ready' | 'error'; items: AcceptanceCheckDto[]; error: string };
export function AcceptancePanel(props: MetricsViewProps & { stale: boolean; onClose(): void; onStatus(message: string): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ check: AcceptanceCheckDto; sheet: MetricsViewProps['sheet']; runId: string } | null>(null);
  const [savedRun, setSavedRun] = useState('');
  const [history, setHistory] = useState<HistoryState>({ status: 'loading', items: [], error: '' });
  const [reload, setReload] = useState(0);
  const scope = `${props.project.id}:${props.sheet.id}`;
  const identity = useRef({ scope, api: props.api, cache: props.draftCache, role: props.role, generation: Symbol() });
  if (identity.current.scope !== scope || identity.current.api !== props.api || identity.current.cache !== props.draftCache || identity.current.role !== props.role) identity.current = { scope, api: props.api, cache: props.draftCache, role: props.role, generation: Symbol() };
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const criteria = localAcceptance(props.sheet, props.analysis, props.stale);
  const guest = props.role === 'guest';
  const canCheck = ['leader', 'analyst', 'checker'].includes(props.role);
  const blocked = !canCheck || !props.online || props.stale || props.recoveryReadOnly || busy || (props.role !== 'checker' && (!props.analysis.isValid || props.analysis.effectiveValidOutput === null));
  useEffect(() => {
    setResult(null); setSavedRun(''); setError('');
  }, [scope, props.api, props.draftCache, props.role]);
  useEffect(() => {
    if (guest || !props.online) return;
    let current = true;
    setHistory({ status: 'loading', items: [], error: '' });
    void props.api.listAcceptanceChecks(props.project.id, { sheetId: props.sheet.id, limit: 10 }).then(page => {
      if (current) setHistory({ status: 'ready', items: page.items, error: '' });
    }).catch(caught => { if (current) setHistory({ status: 'error', items: [], error: caught instanceof Error ? caught.message : 'Не удалось загрузить историю приёмки.' }); });
    return () => { current = false; };
  }, [guest, props.online, props.project.id, props.sheet.id, props.api, props.draftCache, reload]);
  const check = async () => {
    if (blocked) return;
    const generation = identity.current.generation;
    const active = () => mounted.current && identity.current.generation === generation;
    setBusy(true); setError('');
    try {
      let runId: string;
      if (props.role === 'checker') {
        const runs = await props.api.listRuns(props.project.id, { sheetId: props.sheet.id, limit: 1 });
        if (!active()) return;
        const run = runs.items[0];
        if (!run) throw new Error('Сохранённых прогонов этого листа нет. Попросите аналитика сохранить расчёт.');
        runId = run.id;
      } else { const run = await props.onSaveRun(); if (!active()) return; runId = run.id; }
      setSavedRun(runId);
      const checked = await props.api.checkAcceptance(props.project.id, runId, props.sheet.id);
      if (!active()) return;
      setResult({ check: checked, sheet: props.sheet, runId }); setReload(value => value + 1); props.onStatus('Серверная проверка сохранена в истории приёмки.');
    } catch (caught) { if (active()) setError(caught instanceof Error ? caught.message : 'Серверная приёмка не выполнена.'); }
    finally { if (mounted.current) setBusy(false); }
  };
  return <Dialog title={guest ? 'Локальная предварительная проверка' : 'Проверка расчёта и история'} onClose={() => { if (!busy) props.onClose(); }} wide busy={busy}><section className="mx-acceptance">
    <p>{guest ? 'Результат рассчитан на устройстве. Для серверного аудита войдите в команду.' : 'Серверная проверка появляется только после ответа сервера и относится к сохранённому прогону.'}</p>
    <h3>Текущая локальная предварительная проверка</h3><p className="ui-help">Текущий лист: {props.sheet.name}. {props.stale ? 'Результат неактуален: завершите числовой ввод.' : 'Предварительная оценка, не серверный аудит.'}</p>
    <TableRegion label="Четыре локальных критерия"><table><caption className="mx-visually-hidden">Критерии текущей локальной оценки</caption><thead><tr><th scope="col">Критерий</th><th scope="col">Значение</th><th scope="col">Результат</th></tr></thead><tbody>{criteria.map(item => <tr key={item.label}><th scope="row">{item.label}</th><td>{item.actual}</td><td>{item.passed ? 'Выполнен' : 'Не выполнен / нет данных'}</td></tr>)}</tbody></table></TableRegion>
    <ErrorMessage error={error} />
    {!guest && <><button type="button" className="ui-button--primary" disabled={!!blocked} onClick={() => void check()}>{busy ? 'Выполняется серверная проверка…' : props.role === 'checker' ? 'Проверить последний сохранённый прогон' : 'Сохранить прогон и проверить на сервере'}</button>
      {!canCheck && <p>Серверная проверка доступна руководителю, аналитику и проверяющему.</p>}{!props.online && <p className="ui-alert ui-alert--warning">Серверная проверка невозможна офлайн. Подключитесь к сети; локальная оценка доступна выше.</p>}
      {props.role === 'checker' && <p className="ui-help">Проверяющий использует последний сохранённый прогон этого листа. Локальный тест нулевого выпуска в аудит не отправляется.</p>}
      {props.role !== 'checker' && (!props.analysis.isValid || props.analysis.effectiveValidOutput === null) && <p className="ui-help">Сохранение прогона недоступно: исправьте ошибки или дополните исходные данные.</p>}</>}
    {savedRun && <section><h3>Сохранённый прогон</h3><p>Идентификатор: {savedRun}. Проверка относится к этому прогону.</p></section>}
    {result && <section className="mx-server-result"><h3>{result.check.passed ? 'Серверная проверка: критерии выполнены' : 'Серверная проверка: критерии не выполнены'}</h3><p>Сохранённый прогон {result.runId}. Версия документа {result.check.document_version}. {new Date(result.check.created_at).toLocaleString('ru-RU')}.</p>{result.sheet !== props.sheet && <p className="ui-alert ui-alert--warning">Лист изменился после проверки. Этот результат относится к сохранённому прогону.</p>}<ul>
      <li>Выпуск: {String(result.check.criteria.actual_output ?? 'Не задано')} / {String(result.check.criteria.target_output)} — {result.check.criteria.output_ok ? 'выполнен' : 'не выполнен'}</li><li>ВПП: {String(result.check.criteria.actual_vpp_min ?? 'Не задано')} / {String(result.check.criteria.vpp_limit_min)} мин — {result.check.criteria.vpp_ok ? 'выполнен' : 'не выполнен'}</li><li>Секунды: {result.check.criteria.time_unit_confirmed_ok ? 'подтверждены' : 'не подтверждены'}</li><li>Защита div/0: {result.check.criteria.no_div_zero_ok ? 'выполнена' : 'не выполнена'}</li></ul></section>}
    {!guest && <section className="mx-acceptance-history"><div className="mx-section-heading"><h3>История серверных проверок</h3><button type="button" disabled={!props.online || busy || history.status === 'loading'} onClick={() => setReload(value => value + 1)}>Обновить историю</button></div>
      {!props.online ? <p className="ui-help">История недоступна офлайн. Подключитесь к сети для загрузки.</p> : history.status === 'loading' ? <p role="status">Загружается история проверок…</p> : history.status === 'error' ? <ErrorMessage error={history.error} /> : !history.items.length ? <p>Сохранённых проверок пока нет.</p> : <TableRegion label="История приёмки"><table><caption className="mx-visually-hidden">Сохранённые серверные проверки</caption><thead><tr><th scope="col">Дата</th><th scope="col">Версия</th><th scope="col">Результат</th><th scope="col">Выпуск</th></tr></thead><tbody>{history.items.map(item => <tr key={item.id}><th scope="row">{new Date(item.created_at).toLocaleString('ru-RU')}</th><td>{item.document_version}</td><td>{item.passed ? 'Критерии выполнены' : 'Не выполнены'}</td><td>{num(item.criteria.actual_output === null ? null : Number(item.criteria.actual_output))}</td></tr>)}</tbody></table></TableRegion>}
    </section>}
  </section></Dialog>;
}
