import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import type { AcceptanceCheckDto } from '../../api/dto';
import type { MetricsViewProps } from './types';
import { localAcceptance, num } from './model';
import { ErrorMessage, TableRegion } from './primitives';

export function AcceptancePanel(props: MetricsViewProps & { stale: boolean; onClose(): void; onStatus(message: string): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AcceptanceCheckDto | null>(null);
  const [history, setHistory] = useState<AcceptanceCheckDto[]>([]);
  const [reload, setReload] = useState(0);
  const criteria = localAcceptance(props.sheet, props.analysis, props.stale);
  const guest = props.role === 'guest';
  const canCheck = ['leader', 'analyst', 'checker'].includes(props.role);
  useEffect(() => {
    if (guest || !props.online) return;
    let current = true;
    void props.api.listAcceptanceChecks(props.project.id, { sheetId: props.sheet.id, limit: 10 }).then(page => {
      if (current) setHistory(page.items);
    }).catch(caught => { if (current) setError(caught instanceof Error ? caught.message : 'Не удалось загрузить историю приёмки.'); });
    return () => { current = false; };
  }, [guest, props.online, props.project.id, props.sheet.id, props.api, reload]);
  const check = async () => {
    setBusy(true); setError('');
    try {
      let runId: string;
      if (props.role === 'checker') {
        const runs = await props.api.listRuns(props.project.id, { sheetId: props.sheet.id, limit: 1 });
        const run = runs.items[0];
        if (!run) throw new Error('Сохранённых прогонов этого листа нет. Попросите аналитика сохранить расчёт.');
        runId = run.id;
      } else {
        const run = await props.onSaveRun(); runId = run.id;
      }
      const checked = await props.api.checkAcceptance(props.project.id, runId, props.sheet.id);
      setResult(checked); setReload(value => value + 1); props.onStatus('Серверная проверка сохранена в истории приёмки.');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Серверная приёмка не выполнена.'); }
    finally { setBusy(false); }
  };
  return <Dialog title={guest ? 'Локальная предварительная проверка' : 'Прогон приёмки'} onClose={props.onClose} wide><section className="mx-acceptance">
    <p>{guest ? 'Результат рассчитан на устройстве. Для серверного аудита войдите в команду.' : 'Официальный аудит появляется только после успешного ответа сервера и связан с сохранённым прогоном.'}</p>
    <h3>Текущая локальная предварительная проверка</h3><TableRegion label="Четыре локальных критерия"><table><thead><tr><th scope="col">Критерий</th><th scope="col">Значение</th><th scope="col">Результат</th></tr></thead><tbody>{criteria.map(item => <tr key={item.label}><th scope="row">{item.label}</th><td>{item.actual}</td><td>{item.passed ? '✓ Выполнен' : 'Не выполнен / нет данных'}</td></tr>)}</tbody></table></TableRegion>
    <ErrorMessage error={error} />
    {!guest && <><button type="button" className="primary" disabled={!canCheck || !props.online || props.stale || busy || (props.role !== 'checker' && (!props.analysis.isValid || props.analysis.effectiveValidOutput === null))} onClick={() => void check()}>{busy ? 'Выполняется серверная проверка…' : props.role === 'checker' ? 'Проверить последний сохранённый прогон' : 'Сохранить прогон и проверить на сервере'}</button>
      {!canCheck && <p>Официальная приёмка доступна руководителю, аналитику и проверяющему.</p>}{!props.online && <p className="mx-alert">Официальная серверная приёмка невозможна офлайн. Подключитесь к сети; локальные результаты доступны выше.</p>}
      {props.role === 'checker' && <p>Проверяющий использует последний сохранённый прогон этого листа. Просмотровый тест div/0 в аудит не отправляется.</p>}</>}
    {result && <section className="mx-server-result"><h3>{result.passed ? 'Сервер: критерии выполнены' : 'Сервер: критерии не выполнены'}</h3><p>Аудит {result.id}. Версия документа {result.document_version}. {new Date(result.created_at).toLocaleString('ru-RU')}.</p><ul>
      <li>Выпуск: {String(result.criteria.actual_output ?? 'Не задано')} / {String(result.criteria.target_output)} — {result.criteria.output_ok ? 'выполнен' : 'не выполнен'}</li>
      <li>ВПП: {String(result.criteria.actual_vpp_min ?? 'Не задано')} / {String(result.criteria.vpp_limit_min)} мин — {result.criteria.vpp_ok ? 'выполнен' : 'не выполнен'}</li>
      <li>Секунды: {result.criteria.time_unit_confirmed_ok ? 'подтверждены' : 'не подтверждены'}</li><li>Защита div/0: {result.criteria.no_div_zero_ok ? 'выполнена' : 'не выполнена'}</li>
    </ul></section>}
    {!guest && <section><h3>История серверных проверок</h3><button type="button" disabled={!props.online || busy} onClick={() => { setError(''); setReload(value => value + 1); }}>Обновить историю</button><TableRegion label="История приёмки"><table><thead><tr><th scope="col">Дата</th><th scope="col">Версия</th><th scope="col">Результат</th><th scope="col">Выпуск</th></tr></thead><tbody>{history.map(item => <tr key={item.id}><th scope="row">{new Date(item.created_at).toLocaleString('ru-RU')}</th><td>{item.document_version}</td><td>{item.passed ? 'Критерии выполнены' : 'Не выполнены'}</td><td>{num(item.criteria.actual_output === null ? null : Number(item.criteria.actual_output))}</td></tr>)}{!history.length && <tr><td colSpan={4}>Сохранённых проверок нет либо история недоступна.</td></tr>}</tbody></table></TableRegion></section>}
  </section></Dialog>;
}
