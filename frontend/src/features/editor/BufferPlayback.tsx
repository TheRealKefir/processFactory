import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { computeInputHash, edgeBuffersAt } from '../../engine';
import type { EdgeBufferHistory, EdgeBufferState, ProcessSheet, SheetAnalysisResult } from '../../types/domain';
import './buffer-playback.css';

export interface BufferPlaybackInput {
  sheet: ProcessSheet;
  analysis: SheetAnalysisResult;
  ownerKey?: string | null;
  projectId?: string;
  draftStale?: boolean;
}
export interface BufferPlaybackRow extends EdgeBufferState { label: string }
export interface BufferPlaybackSlice {
  key: string;
  rows: BufferPlaybackRow[];
  timeSec: number;
  finalOnly: boolean;
}
interface ViewerState { scope: string; open: boolean; timeSec: number; draft: string; error: string }
interface Source { history?: EdgeBufferHistory; horizon: number; events: number[]; short: string; message: string }
export const bufferTimeText = (time: number) => String(time).replace('.', ',');

function sourceFor({ sheet, analysis, draftStale }: BufferPlaybackInput): Source {
  const unavailable = (short: string, message: string): Source => ({ horizon: 0, events: [], short, message });
  if (draftStale) return unavailable('Завершите ввод', 'Очереди приостановлены: завершите ввод или отмените его клавишей Escape');
  if (analysis.calculationMetadata.inputHash !== computeInputHash(sheet) || analysis.calculationMetadata.schemaVersion !== sheet.schemaVersion) {
    return unavailable('Расчёт обновляется', 'Расчёт обновляется');
  }
  if (!analysis.simulation || !analysis.isValid) return unavailable('Очереди недоступны', 'Очереди недоступны: завершите данные и проверьте диагностику');
  const { horizonSec: horizon, edgeBufferHistory: history } = analysis.simulation;
  if (!Number.isFinite(horizon) || horizon < 0) throw new Error('Invalid model horizon');
  if (!history) return unavailable('История не сохранена', 'История очередей не сохранена');
  if (history.timelineVersion !== 1 || history.source !== 'simulation') throw new Error('Unsupported model history');
  if (history.status === 'not_recorded') return { history, horizon, events: [], short: 'Только конец расчёта', message: 'История очередей не сохранена. Доступно только состояние на конец расчёта' };
  if (history.status === 'limit_exceeded') return { history, horizon, events: [], short: 'Лимит истории', message: 'История очередей недоступна: превышен лимит изменений. Доступно состояние на конец расчёта' };
  if (history.status !== 'available') throw new Error('Unknown model history status');
  const events = [...new Set(history.changes.map(change => change.timeSec))].sort((a, b) => a - b);
  if (events.some(time => !Number.isFinite(time) || time < 0 || time > horizon)) throw new Error('Invalid event time');
  return { history, horizon, events, short: '', message: '' };
}

function rowsFor(sheet: ProcessSheet, states: EdgeBufferState[]): BufferPlaybackRow[] {
  const values = new Map(states.map(state => [state.edgeId, state]));
  const refs = new Set(sheet.nodes.filter(node => node.kind === 'ref').map(node => node.id));
  if (values.size !== states.length || states.some(state => !sheet.edges.some(edge => edge.id === state.edgeId)
    || [state.readyQty, state.inTransitQty, state.receivedQty].some(value => !Number.isSafeInteger(value) || value < 0))) {
    throw new Error('Invalid edge buffer source');
  }
  const entities = new Map([...sheet.groups.map(group => [group.id, `${group.code} · ${group.title}`] as const),
    ...sheet.nodes.map(node => [node.id, node.title] as const)]);
  const totals = new Map<string, number>(), seen = new Map<string, number>();
  const edges = sheet.edges.filter(edge => values.has(edge.id));
  for (const edge of edges) {
    if (refs.has(edge.from) || refs.has(edge.to) || !entities.has(edge.from) || !entities.has(edge.to)) throw new Error('Non-DES edge');
    const pair = JSON.stringify([edge.from, edge.to]); totals.set(pair, (totals.get(pair) ?? 0) + 1);
  }
  return edges.map(edge => {
    const pair = JSON.stringify([edge.from, edge.to]), order = (seen.get(pair) ?? 0) + 1; seen.set(pair, order);
    return { ...values.get(edge.id)!, label: `${entities.get(edge.from)} → ${entities.get(edge.to)}${totals.get(pair)! > 1 ? ` · переход ${order}` : ''}` };
  });
}

/** One synchronous slice supplies both the table and Canvas; viewer drafts never edit the project. */
export function useBufferPlayback(input: BufferPlaybackInput) {
  const { sheet, analysis, ownerKey = null, projectId = '' } = input;
  const scope = JSON.stringify([ownerKey, projectId, sheet.id, analysis.calculationMetadata.inputHash, analysis.calculationMetadata.engineVersion]);
  const [stored, setStored] = useState<ViewerState>(() => ({ scope, open: false, timeSec: 0, draft: '0', error: '' }));
  const state = stored.scope === scope ? stored : { scope, open: false, timeSec: 0, draft: '0', error: '' };
  // Reset during rendering, before either consumer can commit a frame from the previous scope.
  if (stored.scope !== scope) setStored(state);
  const source = useMemo(() => {
    try { return sourceFor(input); }
    catch { return { horizon: 0, events: [], short: 'Ошибка источника', message: 'Не удалось показать очереди этого расчёта' } satisfies Source; }
  }, [sheet, analysis, input.draftStale]);
  const selection = useMemo(() => {
    if (!source.history) return { slice: null, failed: false };
    try {
      const finalOnly = source.history.status !== 'available', timeSec = finalOnly ? source.horizon : state.timeSec;
      const states = finalOnly ? source.history.final : edgeBuffersAt(source.history, timeSec, source.horizon);
      if (!states) throw new Error('Missing model slice');
      const slice: BufferPlaybackSlice = { key: JSON.stringify([scope, timeSec, finalOnly]), rows: rowsFor(sheet, states), timeSec, finalOnly };
      return { slice, failed: false };
    } catch { return { slice: null, failed: true }; }
  }, [source, scope, state.timeSec, sheet]);
  const selectTime = (timeSec: number) => {
    if (!Number.isFinite(timeSec) || timeSec < 0 || timeSec > source.horizon) return;
    setStored({ ...state, timeSec, draft: bufferTimeText(timeSec), error: '' });
  };
  const commitTime = () => {
    const time = state.draft.trim() ? Number(state.draft.replace(',', '.')) : NaN;
    if (Number.isFinite(time) && time >= 0 && time <= source.horizon) selectTime(time);
    else setStored({ ...state, error: `Введите время от 0 до ${bufferTimeText(source.horizon)} с` });
  };
  return { ...state, ...selection, sheet, engineVersion: analysis.calculationMetadata.engineVersion,
    horizon: source.horizon, events: source.events,
    short: selection.failed ? 'Ошибка источника' : source.short,
    message: selection.failed ? 'Не удалось показать очереди этого расчёта' : source.message,
    available: source.history?.status === 'available' && !selection.failed,
    selectTime, commitTime,
    setDraft: (draft: string) => setStored({ ...state, draft, error: '' }),
    cancelDraft: () => setStored({ ...state, draft: bufferTimeText(state.timeSec), error: '' }),
    setOpen: (open: boolean) => setStored({ ...state, open }),
  };
}

export function BufferPlayback({ viewer, annotationCount }: { viewer: ReturnType<typeof useBufferPlayback>; annotationCount: number }) {
  const id = useId(), details = useRef<HTMLDetailsElement>(null), tableRegion = useRef<HTMLDivElement>(null);
  const [tableOverflow, setTableOverflow] = useState(false);
  const { slice, horizon, timeSec, events } = viewer;
  const previous = events.findLast(time => time < timeSec), next = events.find(time => time > timeSec);
  useLayoutEffect(() => {
    const element = tableRegion.current;
    if (!element) return;
    const measure = () => setTableOverflow(element.scrollWidth > element.clientWidth);
    measure(); const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element); return () => observer?.disconnect();
  }, [slice, viewer.open]);
  return <details ref={details} className="buffer-playback" open={viewer.open} onKeyDown={event => event.stopPropagation()}
    onToggle={event => {
      const open = event.currentTarget.open;
      if (!open && details.current?.contains(document.activeElement)) details.current.querySelector('summary')?.focus();
      if (open !== viewer.open) viewer.setOpen(open);
    }}>
    <summary><span>Очереди DES</span>{viewer.short && <span className="buffer-playback-state">{viewer.short}</span>}</summary>
    {viewer.open && <div className="buffer-playback-content">
      <p className="buffer-playback-provenance">Модельный прогноз · не производственный замер</p>
      <p>Лист: {viewer.sheet.name}<span className="buffer-playback-source">Версия расчёта: {viewer.engineVersion}</span></p>
      {viewer.message && <p className={`buffer-playback-message${viewer.short === 'Лимит истории' ? ' warning' : ''}`}>{viewer.message}</p>}
      {viewer.available && (horizon === 0 ? <p>Единственный момент: 0 с</p> : <>
        <div className="buffer-playback-time">
          <label htmlFor={`${id}-time`}>Время модели, с<input id={`${id}-time`} inputMode="decimal" type="text" value={viewer.draft}
            aria-invalid={!!viewer.error} aria-describedby={viewer.error ? `${id}-error` : `${id}-horizon`}
            onChange={event => viewer.setDraft(event.currentTarget.value)} onBlur={viewer.commitTime}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); viewer.commitTime(); } if (event.key === 'Escape') { event.preventDefault(); viewer.cancelDraft(); } }} /></label>
          <span id={`${id}-horizon`}>из {bufferTimeText(horizon)} с</span>
          <label className="buffer-playback-range" htmlFor={`${id}-range`}>Выбрать время модели<input id={`${id}-range`} type="range" min={0} max={horizon} step="any" value={timeSec}
            aria-valuetext={`${bufferTimeText(timeSec)} секунд из ${bufferTimeText(horizon)}, модельный прогноз`}
            onChange={event => viewer.selectTime(Number(event.currentTarget.value))}
            onKeyDown={event => { if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); viewer.selectTime(event.key === 'Home' ? 0 : horizon); } }} /></label>
        </div>
        {viewer.error && <p id={`${id}-error`} className="error-text">{viewer.error}</p>}
        <div className="buffer-playback-navigation">
          <button type="button" disabled={timeSec === 0} onClick={() => viewer.selectTime(0)}>В начало</button>
          <button type="button" aria-label="Предыдущее время события" disabled={previous === undefined} onClick={() => previous !== undefined && viewer.selectTime(previous)}>Пред. событие</button>
          <button type="button" aria-label="Следующее время события" disabled={next === undefined} onClick={() => next !== undefined && viewer.selectTime(next)}>След. событие</button>
          <button type="button" disabled={timeSec === horizon} onClick={() => viewer.selectTime(horizon)}>В конец</button>
        </div>
        {(previous === undefined || next === undefined) && <p className="buffer-playback-hint">{previous === undefined ? 'Ранее событий нет. ' : ''}{next === undefined ? 'Позднее событий нет.' : ''}</p>}
      </>)}
      {slice && <>
        <p className="buffer-playback-applied" aria-live="polite">{slice.finalOnly ? 'Конец расчёта' : 'Выбранный момент'}: {bufferTimeText(slice.timeSec)} с</p>
        <p>Перед — перед операцией; готово — готово к отправке; в пути — транспортируется.</p>
        <p className="buffer-playback-hint">Условные единицы данного перехода. Количества разных переходов не складываются в выпуск или денежный НЗП</p>
        <p>На карте {annotationCount} из {slice.rows.length} подписей. Все значения — в таблице очередей</p>
        {viewer.sheet.edges.some(edge => viewer.sheet.nodes.some(node => node.kind === 'ref' && (node.id === edge.from || node.id === edge.to))) && <p>Навигационные связи не участвуют в DES.</p>}
        <details className="buffer-playback-table" onToggle={event => {
          if (!event.currentTarget.open && event.currentTarget.contains(document.activeElement)) event.currentTarget.querySelector('summary')?.focus();
          setTableOverflow(!!tableRegion.current && tableRegion.current.scrollWidth > tableRegion.current.clientWidth);
        }}>
          <summary>Таблица очередей · {slice.rows.length} переходов</summary>
          <div ref={tableRegion} className="buffer-playback-table-region" role="region" aria-label="Таблица очередей" tabIndex={0}>
            <table><caption>Буферы на {slice.finalOnly ? 'конец расчёта' : 'выбранный момент'}: {bufferTimeText(slice.timeSec)} с</caption>
              <thead><tr><th scope="col">Переход</th><th scope="col">Перед операцией</th><th scope="col">Готово к отправке</th><th scope="col">В пути</th></tr></thead>
              <tbody>{slice.rows.map(row => <tr key={row.edgeId} data-buffer-row={row.edgeId}><th scope="row">{row.label}<span className="sr-only">. ID перехода: {row.edgeId}</span></th>
                <td>{row.receivedQty}</td><td>{row.readyQty}</td><td>{row.inTransitQty}</td></tr>)}</tbody>
            </table>
          </div>
          {tableOverflow && <p className="buffer-playback-hint">Таблица прокручивается по горизонтали</p>}
        </details>
      </>}
    </div>}
  </details>;
}
