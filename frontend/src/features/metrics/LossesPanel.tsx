import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { applyOptimizationProposal, proposeOptimizations } from '../../engine';
import { getLossRoot, ISHIKAWA_BRANCHES, type IshikawaBranch, type LossCase8D, type MudaType } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { ErrorMessage, LossDraftContext, TableRegion, type LossDraft, type LossDraftState } from './primitives';
import { num, withSheetIdentity } from './model';

const MUDA: MudaType[] = ['Перепроизводство', 'Избыточные запасы', 'Излишняя транспортировка', 'Лишние движения', 'Избыточная обработка', 'Брак и переделка', 'Ожидание'];
const BRANCHES = ISHIKAWA_BRANCHES;
type LossDraftChange = { type: 'deleted'; id: string; replacement: LossCase8D }
  | { type: 'saved'; submitted: LossCase8D; saved: LossCase8D };
type LossDraftListener = (change: LossDraftChange) => void;
const lossDraftListeners = new WeakMap<Map<string, LossDraftState>, Map<string, Set<LossDraftListener>>>();
const lossDraftRevisions = new WeakMap<LossCase8D, symbol>();
function revisionOf(draft: LossCase8D): symbol {
  let revision = lossDraftRevisions.get(draft);
  if (!revision) { revision = Symbol(); lossDraftRevisions.set(draft, revision); }
  return revision;
}
function cloneDraft(draft: LossCase8D): LossCase8D {
  const clone = structuredClone(draft);
  lossDraftRevisions.set(clone, revisionOf(draft));
  return clone;
}
function subscribeLossDraft(cache: Map<string, LossDraftState>, key: string, listener: LossDraftListener) {
  let scopes = lossDraftListeners.get(cache);
  if (!scopes) { scopes = new Map(); lossDraftListeners.set(cache, scopes); }
  let listeners = scopes.get(key);
  if (!listeners) { listeners = new Set(); scopes.set(key, listeners); }
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) scopes.delete(key); };
}
function transitionLossDraft(current: LossDraftState, change: LossDraftChange): LossDraftState {
  if (change.type === 'deleted') {
    const drafts = { ...current.drafts };
    delete drafts[change.id];
    return { ...current, drafts, ...(current.draft.id === change.id ? { draft: change.replacement, dirty: false } : {}) };
  }
  const matches = (draft: LossCase8D) => draft.id === change.submitted.id && revisionOf(draft) === revisionOf(change.submitted);
  const active = matches(current.draft);
  const inactive = current.drafts[change.submitted.id];
  const matchesInactive = inactive && matches(inactive.draft);
  if (!active && !matchesInactive) return current;
  return { ...current, ...(active ? { draft: change.saved, dirty: false } : {}),
    drafts: matchesInactive ? { ...current.drafts, [change.submitted.id]: { draft: change.saved, dirty: false } } : current.drafts };
}
function emptyLoss(props: MetricsViewProps, entityId?: string): LossCase8D {
  const entity = [...props.sheet.nodes, ...props.sheet.groups].find(item => item.id === entityId);
  return { id: crypto.randomUUID(), sheetId: props.sheet.id, nodeOrEdgeId: entityId ?? '', nodeTitle: entity?.title ?? '',
    mudaType: 'Ожидание', observation: '', whys: [], rootWhyIndex: -1, rootIshikawaBranch: null,
    ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '', Среда: '', Измерения: '' },
    d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft', linkedOptimizationAction: 'custom' };
}
export function LossesPanel(props: MetricsViewProps & { stale?: boolean; onOptimize(): void; onStatus(message: string): void; onDraftStateChange?(): void }) {
  const cache = useContext(LossDraftContext);
  const cacheKey = `${props.project.id}:${props.sheet.id}`;
  const cached = cache?.get(cacheKey);
  const cachedView = props.draftCache?.lossViews?.get(cacheKey);
  const requested = props.project.losses.find(loss => loss.id === props.initialLossId);
  const [draft, setDraft] = useState<LossCase8D>(() => cloneDraft(requested ? (cached?.draft.id === requested.id ? cached.draft : cached?.drafts[requested.id]?.draft ?? requested) : cached?.draft ?? emptyLoss(props, props.initialLossEntityId)));
  const [dirty, setDirty] = useState(requested ? (cached?.draft.id === requested.id ? cached.dirty : cached?.drafts[requested.id]?.dirty ?? false) : cached?.dirty ?? false);
  const [allSheets, setAllSheets] = useState(cachedView?.allSheets ?? false);
  const [step, setStep] = useState(cachedView?.step ?? 1);
  const [method, setMethod] = useState<'whys' | 'ishikawa'>(cachedView?.method ?? 'whys');
  const [recordOpen, setRecordOpen] = useState(cachedView?.recordOpen ?? !!(props.initialLossId || props.initialLossEntityId));
  const [search, setSearch] = useState(cachedView?.search ?? '');
  const [confirmed, setConfirmed] = useState(false);
  const journal = useRef<HTMLElement>(null);
  const journalScroll = useRef(cachedView?.journalScrollTop ?? 0);
  const objectField = useRef<HTMLSelectElement>(null);
  const observationField = useRef<HTMLTextAreaElement>(null);
  const [invalid, setInvalid] = useState<'object' | 'observation' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [drafts, setDrafts] = useState<Record<string, LossDraft>>(() => ({ ...cached?.drafts, ...(requested && cached?.draft && cached.draft.id !== requested.id ? { [cached.draft.id]: { draft: cached.draft, dirty: cached.dirty } } : {}) }));
  const currentDraft = useRef<LossDraftState>({ draft, dirty, drafts });
  currentDraft.current = { draft, dirty, drafts };
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const applyDraftChange = useCallback((change: LossDraftChange) => {
    const current = currentDraft.current;
    const next = transitionLossDraft(current, change);
    if (next === current) return;
    currentDraft.current = next;
    setDraft(next.draft); setDirty(next.dirty); setDrafts(next.drafts);
    if (change.type === 'deleted' && current.draft.id === change.id) setStep(1);
  }, []);
  useEffect(() => cache ? subscribeLossDraft(cache, cacheKey, applyDraftChange) : undefined, [cache, cacheKey, applyDraftChange]);
  useEffect(() => { if (props.initialLossEntityId && cached?.draft.nodeOrEdgeId !== props.initialLossEntityId) { setDraft(emptyLoss(props, props.initialLossEntityId)); setDirty(true); setStep(1); } }, [props.initialLossEntityId]);
  useEffect(() => { cache?.set(cacheKey, { draft, dirty, drafts }); props.onDraftStateChange?.(); }, [cache, cacheKey, draft, dirty, drafts, props.onDraftStateChange]);
  useEffect(() => { props.draftCache?.lossViews?.set(cacheKey, { allSheets, step, method, recordOpen, search, journalScrollTop: journalScroll.current }); }, [props.draftCache, cacheKey, allSheets, step, method, recordOpen, search]);
  useEffect(() => { if (!recordOpen && journal.current) { journal.current.scrollTop = journalScroll.current; [...journal.current.querySelectorAll<HTMLButtonElement>('button[data-loss-id]')].find(button => button.dataset.lossId === draft.id)?.focus(); } }, [recordOpen]);
  useEffect(() => { if (invalid && step === 1) (invalid === 'object' ? objectField.current : observationField.current)?.focus(); }, [invalid, step]);
  useEffect(() => { if (!dirty) { const saved = props.project.losses.find(loss => loss.id === draft.id); if (saved) setDraft(cloneDraft(saved)); } }, [props.project.losses, dirty, draft.id]);
  const update = (changes: Partial<LossCase8D>) => { setDraft(value => ({ ...value, ...changes })); setDirty(true); };
  const updateIshikawa = (branch: IshikawaBranch, value: string) => {
    update({ ishikawa6M: { ...draft.ishikawa6M, [branch]: value },
      ...(draft.rootIshikawaBranch === branch ? { rootIshikawaBranch: null } : {}) });
  };
  const selectIshikawaRoot = (branch: IshikawaBranch) => {
    const value = draft.ishikawa6M[branch].trim();
    if (!value) return;
    update({ rootWhyIndex: -1, rootIshikawaBranch: branch });
  };
  const draftSheet = props.project.sheets.find(sheet => sheet.id === draft.sheetId);
  const foreignSheet = draft.sheetId !== props.sheet.id;
  const entities = [...draftSheet?.nodes ?? [], ...draftSheet?.groups ?? []];
  const losses = props.project.losses.filter(loss => (allSheets || loss.sheetId === props.sheet.id) && (!search.trim() || `${loss.nodeTitle} ${loss.observation}`.toLocaleLowerCase('ru-RU').includes(search.trim().toLocaleLowerCase('ru-RU'))));
  const root = getLossRoot(draft);
  const linked = draft.linkedOptimizationAction && draft.linkedOptimizationAction !== 'custom';
  const proposal = useMemo(() => linked && !props.stale ? proposeOptimizations(props.sheet).find(item => item.id === draft.linkedOptimizationAction) : undefined, [props.sheet, props.stale, draft.linkedOptimizationAction, linked]);
  useEffect(() => { setConfirmed(false); }, [props.sheet, props.stale, draft.id, draft.linkedOptimizationAction]);
  const select = (loss?: LossCase8D) => {
    setRecordOpen(true); setInvalid(null);
    if (loss?.id === draft.id) { setStep(1); return; }
    setDrafts(values => ({ ...values, [draft.id]: { draft, dirty } }));
    const previous = loss ? drafts[loss.id] : undefined;
    setDraft(loss ? cloneDraft(previous?.draft ?? loss) : emptyLoss(props));
    setDirty(previous?.dirty ?? false); setStep(1); setError('');
  };
  useEffect(() => { if (props.initialLossId) { const loss = props.project.losses.find(item => item.id === props.initialLossId); if (loss) select(loss); } }, [props.initialLossId]);
  const missingObject = !entities.some(item => item.id === draft.nodeOrEdgeId) && !draftSheet?.edges.some(item => item.id === draft.nodeOrEdgeId);
  const save = async (status: 'draft' | 'applied' = 'draft', newSheet = false) => {
    if (props.readOnly || props.recoveryReadOnly || busy) return;
    if (status === 'applied' && props.stale) { setError('Завершите числовой ввод. Предпросмотр действия неактуален.'); return; }
    if (newSheet && props.project.sheets.length >= 30) { setError('Достигнут предел 30 листов. Освободите место для эксперимента.'); return; }
    if (status === 'applied' && linked && (!proposal?.applicable || !confirmed)) { setError('Проверьте условия связанной оптимизации и подтвердите технологическую выполнимость.'); return; }
    if (status === 'applied' && foreignSheet) { setError('Откройте лист карточки перед применением действия.'); return; }
    if (!draft.nodeOrEdgeId || !draft.observation.trim()) { setInvalid(!draft.nodeOrEdgeId ? 'object' : 'observation'); setStep(1); setError('Выберите объект и опишите наблюдение. Остальной анализ можно сохранить черновиком.'); return; }
    if (status === 'applied' && (!draft.d5Action.trim() || !getLossRoot(draft))) {
      setError('Для действия нужны выбранная коренная причина и описание D5–D6. Черновик можно сохранить сейчас.'); return;
    }
    setBusy(true); setError('');
    try {
      let target = props.sheet;
      if (newSheet) {
        const id = crypto.randomUUID(), name = `${props.sheet.name} — эксперимент`;
        target = draft.linkedOptimizationAction && draft.linkedOptimizationAction !== 'custom'
          ? applyOptimizationProposal(props.sheet, draft.linkedOptimizationAction, id, name)
          : { ...structuredClone(props.sheet), id, name };
        target.nodes = target.nodes.map(node => node.refSheetId === props.sheet.id ? { ...node, refSheetId: id } : node);
        await props.onAddSheet(target); await props.onSetBaseline(props.sheet.id);
      } else if (status === 'applied' && draft.linkedOptimizationAction && draft.linkedOptimizationAction !== 'custom') {
        if (!window.confirm('Применить выбранную оптимизацию к текущему листу? Правку можно отменить.')) return;
        const optimized = applyOptimizationProposal(props.sheet, draft.linkedOptimizationAction, crypto.randomUUID(), props.sheet.name);
        await props.onEdit(next => Object.assign(next, withSheetIdentity(optimized, next)), props.editScope);
      }
      const saved = { ...draft, status };
      lossDraftRevisions.set(saved, revisionOf(draft));
      await props.onSaveLoss(saved);
      // A save can finish after switching cards or leaving Metrics. Acknowledge only
      // this exact submitted draft; newer or unrelated cached input must survive.
      const change: LossDraftChange = { type: 'saved', submitted: draft, saved };
      const current = cache?.get(cacheKey) ?? currentDraft.current;
      cache?.set(cacheKey, transitionLossDraft(current, change));
      if (cache) {
        for (const listener of lossDraftListeners.get(cache)?.get(cacheKey) ?? []) listener(change);
      } else if (mounted.current) applyDraftChange(change);
      props.onDraftStateChange?.();
      props.onStatus(newSheet ? 'Экспериментальный лист создан; исходный выбран базовым.' : status === 'applied' ? 'Действие 8D зафиксировано.' : 'Черновик потери сохранён.');
      if (newSheet) props.onSheetChange(target.id);
    } catch (caught) { if (mounted.current) setError(caught instanceof Error ? caught.message : 'Не удалось сохранить карточку.'); }
    finally { if (mounted.current) setBusy(false); }
  };
  const remove = async () => {
    if (props.readOnly || props.recoveryReadOnly || busy) return;
    if (!window.confirm('Удалить карточку потерь и анализ 8D?')) return;
    const deletingId = draft.id;
    setBusy(true); setError('');
    try {
      await props.onDeleteLoss(deletingId);
      // Deletion may finish after selecting another card or leaving Metrics.
      // Clear the deleted ID without recaching it or changing unrelated input.
      const current = cache?.get(cacheKey) ?? currentDraft.current;
      const replacement = emptyLoss(props);
      const change: LossDraftChange = { type: 'deleted', id: deletingId, replacement };
      const next = transitionLossDraft(current, change);
      cache?.set(cacheKey, next);
      if (cache) {
        for (const listener of lossDraftListeners.get(cache)?.get(cacheKey) ?? []) listener(change);
      } else if (mounted.current) applyDraftChange(change);
      props.onDraftStateChange?.();
      if (mounted.current) props.onStatus('Карточка удалена.');
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : 'Не удалось удалить карточку.');
    } finally { if (mounted.current) setBusy(false); }
  };
  const savedState = dirty ? 'Есть несохранённый ввод' : draft.status === 'applied' ? 'Действие зафиксировано' : draft.nodeOrEdgeId && draft.observation.trim() ? 'Черновик сохранён локально' : 'Новое наблюдение';
  const applyDisabled = props.readOnly || busy || foreignSheet || !!props.stale || (!!linked && (!proposal?.applicable || !confirmed));
  return <div className="mx-loss-layout" data-record-open={recordOpen}>
    <aside ref={journal} className="mx-loss-journal" aria-label="Журнал наблюдений" onScroll={event => { journalScroll.current = event.currentTarget.scrollTop; const view = props.draftCache?.lossViews?.get(cacheKey); if (view) view.journalScrollTop = journalScroll.current; }}>
      <h2 tabIndex={-1}>Журнал потерь</h2><div className="mx-journal-controls"><label className="checkbox"><input type="checkbox" checked={allSheets} onChange={event => setAllSheets(event.target.checked)} /> Все листы</label><span className="ui-help">{allSheets ? 'Все листы проекта' : 'Этот лист'}</span><button type="button" className="ui-button--primary" disabled={props.readOnly} onClick={() => select()}>+ Новое наблюдение</button></div>
      {(props.project.losses.length > 6 || search) && <label className="ui-field">Поиск наблюдений<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>}
      <ul>{losses.map(loss => <li key={loss.id}><button type="button" className="ui-list-row" data-loss-id={loss.id} aria-pressed={draft.id === loss.id} onClick={() => select(loss)}><strong>{loss.nodeTitle || 'Объект'}</strong><span>{loss.observation}</span><small>{(draft.id === loss.id ? dirty : drafts[loss.id]?.dirty) ? 'Есть несохранённый ввод' : loss.status === 'applied' ? 'Действие зафиксировано' : 'Черновик сохранён локально'}{allSheets && <span> · {props.project.sheets.find(sheet => sheet.id === loss.sheetId)?.name ?? 'Лист недоступен'}</span>}</small></button></li>)}</ul>
      {!losses.length && <p>{search ? 'По этому запросу наблюдений нет. Измените поиск или область листов.' : 'Наблюдений пока нет. Выберите объект и запишите потерю.'}</p>}
    </aside>
    <section className="mx-loss-master" aria-label="Мастер 8D" aria-busy={busy}>
      <div className="mx-loss-record-heading"><button type="button" className="ui-button--text mx-journal-back" onClick={() => setRecordOpen(false)}>К журналу</button><div><h2>{draft.nodeTitle || 'Новое наблюдение'}</h2><p className="ui-help">{draftSheet?.name ?? 'Лист недоступен'} · {savedState}</p></div><details className="ui-menu"><summary className="ui-button">Действия записи</summary><div className="ui-menu__content"><button type="button" disabled={!props.project.losses.some(loss => loss.id === draft.id) || props.readOnly || busy} className="ui-button--danger" onClick={() => void remove()}>Удалить карточку</button></div></details></div>
      <div className="mx-loss-steps" aria-label="Шаги анализа 8D">{[1, 2, 3].map(value => <button type="button" key={value} aria-pressed={step === value} onClick={() => setStep(value)}>{value}. {['Потеря', 'Причина', 'Действие 8D'][value - 1]}</button>)}</div>
      <ErrorMessage error={error} />
      {props.readOnly && <p className="ui-help">Только просмотр. <button type="button" data-spotlight-origin={`loss-readonly-${draft.id}`} disabled={!draft.nodeOrEdgeId} onClick={() => props.onFocus(draft.nodeOrEdgeId, draft.sheetId)}>Показать выбранный объект на схеме</button></p>}
      {missingObject && draft.nodeOrEdgeId && <p className="ui-alert ui-alert--warning">Объект удалён. Карточка и анализ остаются в журнале.</p>}
      {foreignSheet && <p className="ui-alert ui-alert--warning">Карточка относится к листу «{draftSheet?.name ?? draft.sheetId}». Применение доступно на её листе. <button type="button" onClick={() => props.onSheetChange(draft.sheetId)}>Перейти к листу карточки</button></p>}
      <fieldset disabled={props.readOnly || busy} className="mx-loss-fields"><legend className="mx-visually-hidden">Данные карточки потерь</legend>
        <section hidden={step !== 1}><h3>Наблюдение</h3><label className="ui-field">Объект схемы<select ref={objectField} aria-invalid={invalid === 'object'} aria-describedby={invalid === 'object' ? 'mx-loss-object-error' : undefined} value={draft.nodeOrEdgeId} onChange={event => { const entity = entities.find(item => item.id === event.target.value); const edge = draftSheet?.edges.find(item => item.id === event.target.value); setInvalid(null); update({ nodeOrEdgeId: event.target.value, nodeTitle: entity?.title ?? (edge ? 'Переход между операциями' : '') }); }}><option value="">Выберите объект</option>{entities.map(entity => <option key={entity.id} value={entity.id}>{entity.title}</option>)}{draftSheet?.edges.map(edge => { const fromTitle = entities.find(e => e.id === edge.from)?.title ?? 'Начало'; const toTitle = entities.find(e => e.id === edge.to)?.title ?? 'Конец'; return <option key={edge.id} value={edge.id}>Связь: {fromTitle} → {toTitle} ({edge.method})</option>; })}</select>{invalid === 'object' && <span id="mx-loss-object-error" className="ui-error">Выберите объект наблюдения.</span>}</label>
          <button type="button" className="ui-button--text" data-spotlight-origin={`loss-${draft.id}`} disabled={!draft.nodeOrEdgeId} onClick={() => props.onFocus(draft.nodeOrEdgeId, draft.sheetId)}>Показать на схеме</button><fieldset><legend>Вид потери</legend><div className="mx-muda">{MUDA.map(muda => <label key={muda}><input type="radio" name={`muda-${draft.id}`} checked={draft.mudaType === muda} onChange={() => update({ mudaType: muda })} />{muda}</label>)}</div></fieldset>
          <label className="ui-field">Наблюдение<textarea ref={observationField} rows={4} value={draft.observation} maxLength={10000} aria-invalid={invalid === 'observation'} aria-describedby={invalid === 'observation' ? 'mx-loss-observation-error' : undefined} onChange={event => { setInvalid(null); update({ observation: event.target.value }); }} />{invalid === 'observation' && <span id="mx-loss-observation-error" className="ui-error">Опишите наблюдение.</span>}</label></section>
        <section hidden={step !== 2}><h3>Коренная причина</h3><div className="mx-toolbar"><button type="button" aria-pressed={method === 'whys'} onClick={() => setMethod('whys')}>5 почему</button><button type="button" aria-pressed={method === 'ishikawa'} onClick={() => setMethod('ishikawa')}>Исикава (6М)</button></div>
          <div hidden={method !== 'whys'}>{Array.from({ length: Math.max(1, draft.whys.length) }, (_, index) => <div className="mx-why" key={index}><label className="ui-field">Почему {index + 1}?<textarea rows={2} value={draft.whys[index] ?? ''} onChange={event => { const whys = [...draft.whys]; whys[index] = event.target.value; update({ whys, ...(draft.rootWhyIndex === index ? { rootWhyIndex: -1, rootIshikawaBranch: null } : {}) }); }} /></label><label className="checkbox"><input type="radio" name={`root-${draft.id}`} checked={draft.rootWhyIndex === index} disabled={!draft.whys[index]?.trim()} onChange={() => update({ rootWhyIndex: index, rootIshikawaBranch: null })} /> Это корень</label></div>)}<button type="button" disabled={draft.whys.length >= 5} onClick={() => update({ whys: [...(draft.whys.length ? draft.whys : ['']), ''] })}>Ещё почему</button></div>
          <div hidden={method !== 'ishikawa'}><p>Запишите причины по шести категориям и явно выберите корень для D4.</p><div className="mx-ishikawa">{BRANCHES.map(branch => { const value = draft.ishikawa6M[branch]; return <label className="ui-field" key={branch}>{branch}<textarea rows={2} value={value} onChange={event => updateIshikawa(branch, event.target.value)} /><span className="checkbox"><input type="radio" name={`ishikawa-root-${draft.id}`} aria-label={`Это корень: ${branch}`} checked={draft.rootIshikawaBranch === branch} disabled={props.readOnly || !value.trim()} onChange={() => selectIshikawaRoot(branch)} />Коренная причина</span></label>; })}</div></div></section>
        <section hidden={step !== 3}><h3>Действие на смену</h3><div className="mx-inherited"><h3>D1–D2. Проблема из наблюдения</h3><p>{draft.observation || 'Заполните наблюдение на шаге 1.'}</p><h3>D4. Коренная причина из анализа</h3><p>{root?.source === 'ishikawa' ? `${root.branch}: ${root.text}` : root?.text ?? 'Отметьте коренную причину на шаге 2.'}</p></div>
          <label className="ui-field">D5–D6. Одно действие на смену<textarea rows={3} value={draft.d5Action} onChange={event => update({ d5Action: event.target.value })} /></label>
          <label className="ui-field">Целевой показатель<select value={draft.targetMetric} onChange={event => update({ targetMetric: event.target.value as LossCase8D['targetMetric'] })}><option value="vpp">ВПП</option><option value="output">Выпуск годных</option><option value="nzp">НЗП</option></select></label>
          <label className="ui-field">Связанная оптимизация<select value={draft.linkedOptimizationAction ?? 'custom'} onChange={event => update({ linkedOptimizationAction: event.target.value as LossCase8D['linkedOptimizationAction'] })}><option value="custom">Собственное действие</option><option value="pei_batch_1">Поток единичных изделий</option><option value="rebalance_bottleneck">Балансировка рабочих мест</option></select></label>
          <details className="ui-disclosure" open={!!(draft.d3Containment || draft.d8Standardization) || undefined}><summary>D3 и D7–D8 · Дополнительные действия</summary><label className="ui-field">D3. Сдерживающее действие<textarea rows={2} value={draft.d3Containment} onChange={event => update({ d3Containment: event.target.value })} /></label><label className="ui-field">D7–D8. Стандартизация и закрепление<textarea rows={2} value={draft.d8Standardization} onChange={event => update({ d8Standardization: event.target.value })} /></label></details>
          <div className="mx-action-preview"><h3>Цель и эффект действия</h3><p>Текущий лист: «{props.sheet.name}». Эксперимент: новый лист «{props.sheet.name} — эксперимент»; исходный останется базовым.</p><p>{linked ? 'Связанная оптимизация изменяет модель. Проверьте условия и состав изменений перед записью.' : 'Собственное действие фиксирует план 8D. Граф модели не меняется; статус «Действие зафиксировано» не доказывает выполнение работ или улучшение факта.'}</p>
            {linked && <>{props.stale ? <p className="ui-alert ui-alert--warning">Предпросмотр неактуален. Завершите числовой ввод.</p> : proposal ? <><ul>{proposal.preconditionsRu.map((text, index) => <li key={index}>{text}</li>)}{proposal.warningsRu.map((text, index) => <li key={`warning-${index}`}>{text}</li>)}</ul><TableRegion label="Изменения связанной оптимизации"><table><caption>Прогноз модели до и после связанного действия</caption><thead><tr><th scope="col">Показатель</th><th scope="col">До</th><th scope="col">После</th><th scope="col">Изменение</th></tr></thead><tbody><tr><th scope="row">Годный выпуск, шт</th><td>{num(proposal.before.effectiveValidOutput)}</td><td>{num(proposal.after.effectiveValidOutput)}</td><td>{num(proposal.delta.outputDelta)}</td></tr><tr><th scope="row">ВПП, с</th><td>{num(proposal.before.simulatedVppSec)}</td><td>{num(proposal.after.simulatedVppSec)}</td><td>{num(proposal.delta.vppDeltaSec)}</td></tr></tbody></table></TableRegion>{proposal.movedSteps.length ? <ul>{proposal.movedSteps.map(move => <li key={move.stepId}>{move.stepTitle}: {move.fromStationCode} → {move.toStationCode}</li>)}</ul> : <p>Передаточные партии исходных переходов будут изменены по выбранному предложению.</p>}<label className="checkbox"><input type="checkbox" checked={confirmed} disabled={!proposal.applicable} onChange={event => setConfirmed(event.target.checked)} /> Подтверждаю технологическую выполнимость связанной оптимизации</label>{!proposal.applicable && <p className="ui-alert ui-alert--warning">Безопасное применение недоступно. Проверьте условия предложения.</p>}</> : <p className="ui-alert ui-alert--warning">Предложение недоступно для текущего листа.</p>}<button type="button" onClick={props.onOptimize}>Предпросмотр оптимизатора</button></>}
          </div></section>
      </fieldset>
      <div className="mx-loss-actions">{step < 3 ? <><button type="button" className="ui-button--primary" onClick={() => setStep(step + 1)}>{step === 1 ? 'К анализу причины' : 'К действию 8D'}</button><button type="button" disabled={props.readOnly || busy} onClick={() => void save('draft')}>Сохранить черновик</button></> : <><button type="button" className="ui-button--primary" disabled={applyDisabled || props.project.sheets.length >= 30} onClick={() => void save('applied', true)}>Создать новый лист (эксперимент)</button><button type="button" disabled={applyDisabled} onClick={() => void save('applied')}>Применить к этой схеме</button><button type="button" className="ui-button--text" disabled={props.readOnly || busy} onClick={() => void save('draft')}>Сохранить черновик</button></>}</div>
      {busy && <p role="status">Сохраняется…</p>}{props.project.sheets.length >= 30 && step === 3 && <p className="ui-help">Достигнут предел 30 листов. Создание эксперимента недоступно.</p>}{props.readOnly && <p className="ui-help">Роль разрешает просмотр карточки, но не запись действия.</p>}
    </section>
  </div>;
}
