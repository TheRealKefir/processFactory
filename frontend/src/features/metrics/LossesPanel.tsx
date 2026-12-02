import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { applyOptimizationProposal } from '../../engine';
import { getLossRoot, ISHIKAWA_BRANCHES, type IshikawaBranch, type LossCase8D, type MudaType } from '../../types/domain';
import type { MetricsViewProps } from './types';
import { ErrorMessage, LossDraftContext, type LossDraft, type LossDraftState } from './primitives';
import { withSheetIdentity } from './model';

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
export function LossesPanel(props: MetricsViewProps & { onOptimize(): void; onStatus(message: string): void; onDraftStateChange?(): void }) {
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
  useEffect(() => { props.draftCache?.lossViews?.set(cacheKey, { allSheets, step, method }); }, [props.draftCache, cacheKey, allSheets, step, method]);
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
  const losses = props.project.losses.filter(loss => allSheets || loss.sheetId === props.sheet.id);
  const root = getLossRoot(draft);
  const select = (loss?: LossCase8D) => {
    if (loss?.id === draft.id) { setStep(1); return; }
    setDrafts(values => ({ ...values, [draft.id]: { draft, dirty } }));
    const previous = loss ? drafts[loss.id] : undefined;
    setDraft(loss ? cloneDraft(previous?.draft ?? loss) : emptyLoss(props));
    setDirty(previous?.dirty ?? false); setStep(1); setError('');
  };
  useEffect(() => { if (props.initialLossId) { const loss = props.project.losses.find(item => item.id === props.initialLossId); if (loss) select(loss); } }, [props.initialLossId]);
  const missingObject = !entities.some(item => item.id === draft.nodeOrEdgeId) && !draftSheet?.edges.some(item => item.id === draft.nodeOrEdgeId);
  const save = async (status: 'draft' | 'applied' = 'draft', newSheet = false) => {
    if (status === 'applied' && foreignSheet) { setError('Откройте лист карточки перед применением действия.'); return; }
    if (!draft.nodeOrEdgeId || !draft.observation.trim()) { setError('Выберите объект и опишите наблюдение. Остальной анализ можно сохранить черновиком.'); return; }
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
        await props.onEdit(next => Object.assign(next, withSheetIdentity(optimized, next)));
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
  return <div className="mx-loss-layout">
    <aside className="mx-loss-journal" aria-label="Журнал наблюдений"><h2>Журнал потерь</h2><label><input type="checkbox" checked={allSheets} onChange={event => setAllSheets(event.target.checked)} /> Все листы</label>
      <button type="button" disabled={props.readOnly} onClick={() => select()}>+ Новое наблюдение</button><ul>{losses.map(loss => <li key={loss.id}><button type="button" aria-pressed={draft.id === loss.id} onClick={() => select(loss)}><strong>{loss.nodeTitle || 'Объект'}</strong><span>{loss.observation}</span><small>{loss.status === 'applied' ? 'Действие зафиксировано' : 'Черновик'}{drafts[loss.id]?.dirty ? ' · Есть локальный ввод' : ''}</small></button></li>)}</ul>
      {!losses.length && <p>Наблюдений пока нет. Выберите объект и запишите потерю.</p>}</aside>
    <section className="mx-loss-master" aria-label="Мастер 8D"><div className="mx-toolbar">{[1, 2, 3].map(value => <button type="button" key={value} aria-pressed={step === value} onClick={() => setStep(value)}>{value}. {['Потеря', 'Причина', 'Действие 8D'][value - 1]}</button>)}{props.readOnly && <button type="button" data-spotlight-origin={`loss-readonly-${draft.id}`} disabled={!draft.nodeOrEdgeId} onClick={() => props.onFocus(draft.nodeOrEdgeId, draft.sheetId)}>Показать выбранный объект на схеме</button>}</div>
      <ErrorMessage error={error} /><p className="mx-caption">{dirty ? 'Есть несохранённый ввод' : 'Карточка сохранена либо ещё не начата'}. Черновик доступен на любом шаге.</p>
      {missingObject && draft.nodeOrEdgeId && <p className="mx-alert">Объект удалён. Карточка и анализ остаются в журнале.</p>}
      {foreignSheet && <p className="mx-alert">Карточка относится к листу «{draftSheet?.name ?? draft.sheetId}». Применение доступно на её листе. <button type="button" onClick={() => props.onSheetChange(draft.sheetId)}>Перейти к листу карточки</button></p>}
      <fieldset disabled={props.readOnly || busy} className="mx-loss-fields"><legend className="mx-visually-hidden">Данные карточки потерь</legend>
        <section hidden={step !== 1}><h2>1. Суть потери</h2><label>Объект схемы<select value={draft.nodeOrEdgeId} onChange={event => { const entity = entities.find(item => item.id === event.target.value); const edge = draftSheet?.edges.find(item => item.id === event.target.value); update({ nodeOrEdgeId: event.target.value, nodeTitle: entity?.title ?? (edge ? 'Переход между операциями' : '') }); }}><option value="">Выберите объект</option>{entities.map(entity => <option key={entity.id} value={entity.id}>{entity.title}</option>)}{draftSheet?.edges.map(edge => <option key={edge.id} value={edge.id}>Связь: {edge.method}</option>)}</select></label>
          <button type="button" data-spotlight-origin={`loss-${draft.id}`} disabled={!draft.nodeOrEdgeId} onClick={() => props.onFocus(draft.nodeOrEdgeId, draft.sheetId)}>Показать на схеме</button><fieldset><legend>Вид потери (Muda)</legend><div className="mx-muda">{MUDA.map(muda => <label key={muda}><input type="radio" name={`muda-${draft.id}`} checked={draft.mudaType === muda} onChange={() => update({ mudaType: muda })} />{muda}</label>)}</div></fieldset>
          <label>Наблюдение<textarea rows={4} value={draft.observation} maxLength={10000} onChange={event => update({ observation: event.target.value })} /></label><button type="button" onClick={() => setStep(2)}>К анализу причины</button></section>
        <section hidden={step !== 2}><h2>2. Коренная причина</h2><div className="mx-toolbar"><button type="button" aria-pressed={method === 'whys'} onClick={() => setMethod('whys')}>5 почему</button><button type="button" aria-pressed={method === 'ishikawa'} onClick={() => setMethod('ishikawa')}>Исикава (6М)</button></div>
      <div hidden={method !== 'whys'}>{Array.from({ length: Math.max(1, draft.whys.length) }, (_, index) => <div className="mx-why" key={index}><label>Почему {index + 1}?<textarea rows={2} value={draft.whys[index] ?? ''} onChange={event => { const whys = [...draft.whys]; whys[index] = event.target.value; update({ whys, ...(draft.rootWhyIndex === index ? { rootWhyIndex: -1, rootIshikawaBranch: null } : {}) }); }} /></label><label><input type="radio" name={`root-${draft.id}`} checked={draft.rootWhyIndex === index} disabled={!draft.whys[index]?.trim()} onChange={() => update({ rootWhyIndex: index, rootIshikawaBranch: null })} /> Это корень</label></div>)}<button type="button" disabled={draft.whys.length >= 5} onClick={() => update({ whys: [...(draft.whys.length ? draft.whys : ['']), ''] })}>+ Ещё почему</button></div>
          <div hidden={method !== 'ishikawa'}><p>Запишите причины по шести категориям и явно выберите корень для D4.</p><div className="mx-ishikawa">{BRANCHES.map(branch => { const value = draft.ishikawa6M[branch]; const selectedRoot = draft.rootIshikawaBranch === branch; return <label key={branch}>{branch}<textarea rows={2} value={value} onChange={event => updateIshikawa(branch, event.target.value)} /><span className="checkbox"><input type="radio" name={`ishikawa-root-${draft.id}`} aria-label={`Это корень: ${branch}`} checked={selectedRoot} disabled={props.readOnly || !value.trim()} onChange={() => selectIshikawaRoot(branch)} />Это корень</span></label>; })}</div></div>
          <button type="button" onClick={() => setStep(3)}>К действию 8D</button></section>
        <section hidden={step !== 3}><h2>3. Бланк 8D и действие на смену</h2><div className="mx-inherited"><h3>D1–D2. Проблема из наблюдения</h3><p>{draft.observation || 'Заполните наблюдение на шаге 1.'}</p><h3>D4. Коренная причина из анализа</h3><p>{root?.source === 'ishikawa' ? `${root.branch}: ${root.text}` : root?.text ?? 'Отметьте коренную причину на шаге 2.'}</p></div>
          <label>D3. Сдерживающее действие<textarea rows={2} value={draft.d3Containment} onChange={event => update({ d3Containment: event.target.value })} /></label><label>D5–D6. Одно действие на смену<textarea rows={3} value={draft.d5Action} onChange={event => update({ d5Action: event.target.value })} /></label>
          <label>Целевой показатель<select value={draft.targetMetric} onChange={event => update({ targetMetric: event.target.value as LossCase8D['targetMetric'] })}><option value="vpp">ВПП</option><option value="output">Выпуск годных</option><option value="nzp">НЗП</option></select></label>
          <label>Связанная оптимизация<select value={draft.linkedOptimizationAction ?? 'custom'} onChange={event => update({ linkedOptimizationAction: event.target.value as LossCase8D['linkedOptimizationAction'] })}><option value="custom">Собственное действие</option><option value="pei_batch_1">Поток единичных изделий</option><option value="rebalance_bottleneck">Балансировка рабочих мест</option></select></label><button type="button" onClick={props.onOptimize}>Предпросмотр оптимизатора</button>
          <label>D7–D8. Стандартизация и закрепление<textarea rows={2} value={draft.d8Standardization} onChange={event => update({ d8Standardization: event.target.value })} /></label></section>
      </fieldset>
      <div className="mx-toolbar mx-loss-actions"><button type="button" disabled={props.readOnly || busy} onClick={() => void save('draft')}>Сохранить черновик</button><button type="button" disabled={props.readOnly || busy || foreignSheet} onClick={() => void save('applied')}>Применить к этой схеме</button><button type="button" disabled={props.readOnly || busy || foreignSheet || props.project.sheets.length >= 30} onClick={() => void save('applied', true)}>Создать новый лист (эксперимент)</button>
        {props.project.losses.some(loss => loss.id === draft.id) && <button type="button" disabled={props.readOnly || busy} className="mx-danger-text" onClick={() => void remove()}>Удалить карточку</button>}</div>
    </section>
  </div>;
}
