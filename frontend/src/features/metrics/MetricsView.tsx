import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analyzeSheet } from '../../engine';
import type { MetricsDraftCache, MetricsTab, MetricsViewProps } from './types';
import { financialAvailable, num, visibleOutput } from './model';
import { DraftContext, DraftScopeContext, LossDraftContext, Provisional } from './primitives';
import { metricsReloadSafe } from './reloadSafety';
import { SummaryTab } from './SummaryTab';
import { ShiftTab } from './ShiftTab';
import { LossesPanel } from './LossesPanel';
import { OptimizerPanel } from './OptimizerPanel';
import { AcceptancePanel } from './AcceptancePanel';
import './metrics.css';

const TABS: { id: MetricsTab; title: string }[] = [
  { id: 'summary', title: 'Сводка, БКИЗП и сравнение смен' },
  { id: 'shift', title: 'Прогон смены и НЗП' },
  { id: 'losses', title: 'Потери · 5 почему · Исикава · 8D' },
];
export function MetricsView(props: MetricsViewProps) {
  const [localTab, setLocalTab] = useState<MetricsTab>('summary');
  const tab = props.activeTab ?? localTab;
  const [localShiftSection, setLocalShiftSection] = useState<'shift' | 'nzp'>('shift');
  const [localSlice, setLocalSlice] = useState('');
  const slice = props.activeSlice ?? localSlice;
  const [zeroPreview, setZeroPreview] = useState(false);
  const [overlay, setOverlay] = useState<'optimizer' | 'acceptance' | null>(null);
  const [status, setStatus] = useState('');
  const localDraftCache = useRef<MetricsDraftCache>({ numeric: new Map(), losses: new Map(), pending: new Map(), lossViews: new Map() });
  const cache = props.draftCache ?? localDraftCache.current;
  const draftCache = cache.numeric;
  const lossDraftCache = cache.losses;
  const pending = cache.pending ??= new Map();
  cache.lossViews ??= new Map();
  const scope = `${props.project.id}:${props.sheet.id}`;
  const reloadScope = `metrics:${scope}`;
  const reportReloadSafety = useCallback(() => {
    props.onReloadSafetyChange?.(reloadScope, metricsReloadSafe(cache, props.project.id, props.sheet.id));
  }, [cache, props.project.id, props.sheet.id, props.onReloadSafetyChange, reloadScope]);
  const trackSave = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    pending.set(reloadScope, (pending.get(reloadScope) ?? 0) + 1);
    props.onReloadSafetyChange?.(reloadScope, false);
    try { return await action(); }
    finally {
      const remaining = (pending.get(reloadScope) ?? 1) - 1;
      if (remaining) pending.set(reloadScope, remaining); else pending.delete(reloadScope);
      reportReloadSafety();
    }
  }, [pending, reloadScope, props.onReloadSafetyChange, reportReloadSafety]);
  const cachedInvalid = () => new Set([...draftCache]
    .filter(([id, draft]) => id.startsWith(`${scope}:`) && draft.dirty).map(([id]) => id));
  const [draftState, setDraftState] = useState(() => ({ cache: draftCache, scope, invalid: cachedInvalid(), cacheGeneration: 0 }));
  let invalid = draftState.invalid;
  let cacheGeneration = draftState.cacheGeneration;
  // Change the rendered scope synchronously: an effect would expose the previous
  // sheet for one render, and retaining its state would resurrect it after ABA.
  if (draftState.cache !== draftCache || draftState.scope !== scope) {
    invalid = cachedInvalid();
    if (draftState.cache !== draftCache) cacheGeneration += 1;
    setDraftState({ cache: draftCache, scope, invalid, cacheGeneration });
  }
  const [localBaseline, setLocalBaseline] = useState(props.project.compareBaselineSheetId);
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    tabButtons.current[TABS.findIndex(item => item.id === tab)]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [tab, scope]);
  const reportDraft = useCallback((id: string, bad: boolean) => setDraftState(current => {
    // A save may acknowledge an unmounted field from another sheet or owner.
    // Its cache is still reconciled by NumberField; only the active UI is scoped.
    if (current.cache !== draftCache || current.scope !== scope || !id.startsWith(`${scope}:`)) return current;
    if (current.invalid.has(id) === bad) return current;
    const next = new Set(current.invalid); if (bad) next.add(id); else next.delete(id);
    return { ...current, invalid: next };
  }), [draftCache, scope]);
  const stale = invalid.size > 0;
  useEffect(() => { props.onDraftValidityChange?.(!stale); }, [stale, scope, draftCache, props.onDraftValidityChange]);
  useEffect(reportReloadSafety, [invalid, reportReloadSafety]);
  useEffect(() => { setLocalSlice(''); setZeroPreview(false); setOverlay(null); }, [scope, draftCache]);
  const analysis = useMemo(() => props.readOnly && zeroPreview
    ? analyzeSheet({ ...props.sheet, testDivZeroMode: true }) : props.analysis, [props.readOnly, zeroPreview, props.sheet, props.analysis]);
  const viewProps = { ...props, analysis, draftCache: cache,
    onEdit: (...args: Parameters<MetricsViewProps['onEdit']>) => trackSave(() => props.onEdit(...args)),
    onSaveLoss: (loss: Parameters<MetricsViewProps['onSaveLoss']>[0]) => trackSave(() => props.onSaveLoss(loss)),
    onDeleteLoss: (id: string) => trackSave(() => props.onDeleteLoss(id)),
    onAddSheet: (sheet: Parameters<MetricsViewProps['onAddSheet']>[0]) => trackSave(() => props.onAddSheet(sheet)),
    project: props.readOnly ? { ...props.project, compareBaselineSheetId: localBaseline } : props.project,
    onSetBaseline: props.readOnly ? async (id: string) => { setLocalBaseline(id); } : (id: string) => trackSave(() => props.onSetBaseline(id)) };
  const output = visibleOutput(props.sheet, analysis, stale);
  const changeTab = (next: MetricsTab) => { setLocalTab(next); props.onTabChange?.(next); };
  const changeShiftSection = (next: 'shift' | 'nzp') => setLocalShiftSection(next);
  const changeSlice = (next: string) => { setLocalSlice(next); props.onSliceChange?.(next); };
  const toggleZero = () => {
    if (props.readOnly) setZeroPreview(value => !value);
    else void viewProps.onEdit(sheet => { sheet.testDivZeroMode = !sheet.testDivZeroMode; }).catch(caught => setStatus(caught instanceof Error ? caught.message : 'Не удалось изменить тест.'));
  };
  const zeroActive = props.readOnly ? zeroPreview : props.sheet.testDivZeroMode;
  return <DraftContext.Provider value={reportDraft}><section className="mx-view" aria-label="Метрики и Инфоцентр">
    <header className="mx-header">
      <div className="mx-header-title">
        <button type="button" className="mx-back-btn" onClick={props.onBack}>← К схеме</button>
        <h1 className="ui-heading-workspace" data-workspace-heading tabIndex={-1}>Метрики и Инфоцентр</h1>
      </div>
      <div className="mx-header-controls">
        <label className="mx-header-field"><span>Активный лист</span><select value={props.sheet.id} onChange={event => props.onSheetChange(event.target.value)}>{props.project.sheets.map(sheet => <option key={sheet.id} value={sheet.id}>{sheet.name}</option>)}</select></label>
        <label className="mx-header-field"><span>Срез</span><select value={slice} onChange={event => changeSlice(event.target.value)}><option value="">Весь процесс</option>{analysis.stationMetrics.map(station => <option key={station.stationId} value={station.stationId}>{station.title}</option>)}</select></label>
      </div>
      <div className="mx-toolbar">
        <button type="button" onClick={() => setOverlay('optimizer')}>Предложить оптимизацию</button>
        <button type="button" className="ui-button--primary" disabled={props.recoveryReadOnly} onClick={() => setOverlay('acceptance')}>Запустить прогон приёмки</button>
      </div>
    </header>
    <div className="mx-subbar">
      <div className="mx-navigation"><div className="mx-tabs ui-tabs" role="tablist" aria-label="Разделы Метрик и Инфоцентра">{TABS.map((item, index) => <button type="button" id={`mx-tab-${item.id}`} key={item.id} ref={element => { tabButtons.current[index] = element; }} role="tab" aria-selected={tab === item.id} aria-controls={`mx-panel-${item.id}`} tabIndex={tab === item.id ? 0 : -1} onClick={() => changeTab(item.id)} onFocus={event => event.currentTarget.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })} onKeyDown={event => {
        let next = index;
        if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
        else if (event.key === 'ArrowLeft') next = (index + TABS.length - 1) % TABS.length;
        else if (event.key === 'Home') next = 0; else if (event.key === 'End') next = TABS.length - 1; else return;
        event.preventDefault(); event.stopPropagation(); changeTab(TABS[next]!.id); tabButtons.current[next]?.focus();
      }}>{item.title}</button>)}</div>{tab === 'summary' && <button type="button" className="mx-comparison-jump ui-button--text" onClick={() => { const comparison = document.getElementById('mx-comparison'); comparison?.scrollIntoView?.({ block: 'start' }); comparison?.focus({ preventScroll: true }); }}>К сравнению</button>}</div>
      <div className="mx-calculation-state">
        <label className="checkbox"><input type="checkbox" checked={props.sheet.shiftConfig.timeUnitConfirmed} disabled={props.readOnly} onChange={event => { const checked = event.currentTarget.checked; void viewProps.onEdit(sheet => { sheet.shiftConfig.timeUnitConfirmed = checked; }).catch(caught => setStatus(caught instanceof Error ? caught.message : 'Не удалось подтвердить секунды.')); }} /> Подтверждаю: время в секундах (такт {num(props.sheet.shiftConfig.taktSec)} с)</label>
        <Provisional />
        <span className="ui-help">{props.sheet.shiftConfig.marksMode === 'manual' ? 'Ручные отметки' : 'Прогноз модели'} · {stale ? 'Неактуально' : 'Текущий лист'}</span>
        {props.readOnly && <span className="ui-help">{props.recoveryReadOnly ? 'Просмотр для восстановления' : 'Только просмотр и приёмка'}</span>}
        <button type="button" className="mx-zero-test-btn" aria-pressed={zeroActive} onClick={toggleZero} title="Проверка защиты от деления на ноль при нулевом выпуске">Тест: 0 изделий (div/0)</button>
      </div>
    </div>
    {status && <p className="mx-live-status" role="status" aria-live="polite">{status}</p>}
    {zeroActive && <p className="ui-alert ui-alert--warning" role="status">Тест нулевого выпуска включён. {props.readOnly ? 'Изменено только локальное представление; лист не меняется.' : 'Тест записан в текущем листе.'} <button type="button" onClick={toggleZero}>Выключить тест</button></p>}
    {stale && <p className="ui-alert ui-alert--warning" role="status">Есть незавершённый числовой ввод. Зависимые показатели неактуальны; завершите поле или нажмите Escape для возврата значения.</p>}
    {!stale && output === 0 && financialAvailable(analysis) && analysis.finance.divisionByZero && <p className="ui-alert ui-alert--danger" role="alert">Нулевой выпуск: себестоимость единицы не рассчитана (div/0).</p>}
    {!stale && output === null && <p className="ui-alert">Выпуск не задан или расчёт недоступен. Неизвестное значение не заменяется нулём.</p>}
    {!!analysis.errors.length && <details className="mx-diagnostics ui-disclosure"><summary>Ошибки расчёта: {analysis.errors.length}</summary><ul>{analysis.errors.map((item, index) => <li key={`${item.code}-${index}`}><button type="button" className="ui-button--text" onClick={() => { if (item.entityIds[0]) props.onFocus(item.entityIds[0]); else changeTab(item.fieldPath.startsWith('manualMarks') || item.fieldPath.startsWith('nzpItems') ? 'shift' : 'summary'); }}>{item.messageRu}</button></li>)}</ul></details>}
    <DraftScopeContext.Provider value={{ scope, cache: draftCache, onDraftStateChange: reportReloadSafety }}><LossDraftContext.Provider value={lossDraftCache}><div className="mx-panels" key={`${cacheGeneration}:${scope}`}>
      <div id="mx-panel-summary" role="tabpanel" aria-labelledby="mx-tab-summary" hidden={tab !== 'summary'}><SummaryTab {...viewProps} stale={stale} slice={slice} onShift={() => changeTab('shift')} onInventory={() => { changeShiftSection('nzp'); changeTab('shift'); }} /></div>
      <div id="mx-panel-shift" role="tabpanel" aria-labelledby="mx-tab-shift" hidden={tab !== 'shift'}><ShiftTab {...viewProps} stale={stale} section={localShiftSection} onSectionChange={changeShiftSection} /></div>
      <div id="mx-panel-losses" role="tabpanel" aria-labelledby="mx-tab-losses" hidden={tab !== 'losses'}><LossesPanel {...viewProps} stale={stale} onDraftStateChange={reportReloadSafety} onOptimize={() => setOverlay('optimizer')} onStatus={setStatus} /></div>
    </div></LossDraftContext.Provider></DraftScopeContext.Provider>
    <details className="mx-calculation-details ui-disclosure"><summary>О расчёте</summary><p className="ui-help">Прогноз модели не является измеренным производственным фактом. Полная версия и происхождение:</p><dl className="mx-metadata">{Object.entries(analysis.calculationMetadata).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd></div>)}</dl></details>
    {overlay === 'optimizer' && <OptimizerPanel {...viewProps} stale={stale} onClose={() => setOverlay(null)} onStatus={setStatus} />}
    {overlay === 'acceptance' && !props.recoveryReadOnly && <AcceptancePanel {...viewProps} stale={stale} onClose={() => setOverlay(null)} onStatus={setStatus} />}
  </section></DraftContext.Provider>;
}
