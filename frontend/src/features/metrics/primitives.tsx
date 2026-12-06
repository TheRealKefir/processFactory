import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { LossCase8D } from '../../types/domain';
import { acknowledgeNumericDraft, useNumericDraftAcknowledgement, type SharedNumericDraft } from '../../components/NumericField';
import { parseNumericDraft } from './model';

export const DraftContext = createContext<(id: string, invalid: boolean) => void>(() => {});
export type NumericDraft = SharedNumericDraft;
export interface LossDraft { draft: LossCase8D; dirty: boolean }
export interface LossDraftState extends LossDraft { drafts: Record<string, LossDraft> }
export const DraftScopeContext = createContext<{ scope: string; cache: Map<string, NumericDraft>; onDraftStateChange?(): void } | null>(null);
export const LossDraftContext = createContext<Map<string, LossDraftState> | null>(null);
export function NumberField({ label, fieldKey, value, onCommit, min = 0, max = Number.MAX_SAFE_INTEGER, integer = false, disabled = false, step }: {
  label: string; fieldKey?: string; value: number | undefined; onCommit(value: number): void | Promise<void>; min?: number; max?: number; integer?: boolean; disabled?: boolean; step?: number;
}) {
  const id = useId();
  const report = useContext(DraftContext);
  const scope = useContext(DraftScopeContext);
  const cacheKey = `${scope?.scope ?? ''}:${fieldKey ?? label}`;
  const reportId = scope ? cacheKey : id;
  const cached = scope?.cache.get(cacheKey);
  const [draft, setDraft] = useState(cached?.text ?? (value === undefined || Number.isNaN(value) ? '' : String(value)));
  const [dirty, setDirty] = useState(cached?.dirty ?? false);
  const [error, setError] = useState(cached?.error ?? '');
  const [saving, setSaving] = useState(false);
  const draftRef = useRef(draft);
  const dirtyRef = useRef(dirty);
  const mounted = useRef(true);
  const revision = useRef(cached?.revision ?? Symbol());
  const pendingRevision = useRef<symbol | null>(null);
  useNumericDraftAcknowledgement(scope?.cache, cacheKey, savedRevision => {
    if (revision.current === savedRevision) { dirtyRef.current = false; setDirty(false); setError(''); report(reportId, false); }
  });
  useEffect(() => { if (!dirtyRef.current) { draftRef.current = value === undefined || Number.isNaN(value) ? '' : String(value); setDraft(draftRef.current); } }, [value, dirty]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (!scope?.cache.get(cacheKey)?.dirty) report(reportId, false); }; }, [cacheKey, reportId, report, scope?.cache]);
  useEffect(() => { if (dirty) report(reportId, true); }, [dirty, reportId, report]);
  useEffect(() => { if (dirty) scope?.cache.set(cacheKey, { text: draft, dirty, error, revision: revision.current }); else scope?.cache.delete(cacheKey); }, [cacheKey, draft, dirty, error, scope]);
  const saveDraft = async (text: string, savingRevision: symbol) => {
    if (disabled || pendingRevision.current === savingRevision) return;
    const parsed = parseNumericDraft(text, min, max, integer);
    if (!parsed.ok) { setError(parsed.message); report(reportId, true); return; }
    pendingRevision.current = savingRevision; setError(''); setSaving(true);
    try {
      await onCommit(parsed.value);
      const acknowledged = acknowledgeNumericDraft(scope?.cache, cacheKey, { text, revision: savingRevision });
      if (acknowledged) { report(reportId, false); scope?.onDraftStateChange?.(); }
      if (!mounted.current || revision.current !== savingRevision) return;
      dirtyRef.current = false; setDirty(false); if (!acknowledged) report(reportId, false);
    } catch (caught) {
      if (!mounted.current || revision.current !== savingRevision) return;
      setError(caught instanceof Error ? caught.message : 'Не удалось сохранить значение.'); report(reportId, true);
    } finally { if (pendingRevision.current === savingRevision) { pendingRevision.current = null; if (mounted.current) setSaving(false); } }
  };
  const commit = () => { if (dirtyRef.current) void saveDraft(draftRef.current, revision.current); };
  const steppedValue = (delta: number) => {
    const parsed = parseNumericDraft(draftRef.current, min, max, integer);
    if (step === undefined || !Number.isFinite(step) || step <= 0 || !parsed.ok) return null;
    const next = parseNumericDraft(String(parsed.value + delta * step), min, max, integer);
    return next.ok ? next.value : null;
  };
  const adjust = (delta: number) => {
    const next = steppedValue(delta);
    if (disabled || next === null) return;
    const text = String(next), nextRevision = Symbol();
    revision.current = nextRevision; draftRef.current = text; dirtyRef.current = true;
    setDraft(text); setDirty(true); setError('');
    // A step can unmount immediately after persistence; publish its exact revision
    // before saving so a later acknowledgement cannot resurrect the previous draft.
    scope?.cache.set(cacheKey, { text, dirty: true, error: '', revision: nextRevision });
    report(reportId, true);
    void saveDraft(text, nextRevision);
  };
  const field = <label className="mx-field ui-field" htmlFor={id}><span id={`${id}-label`}>{label}</span><input className="ui-input" id={id} aria-labelledby={`${id}-label`} value={draft} inputMode={integer ? 'numeric' : 'decimal'}
    disabled={disabled} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
    onChange={event => { revision.current = Symbol(); setDraft(event.target.value); setDirty(true);
      draftRef.current = event.target.value; dirtyRef.current = true;
      setError(''); report(reportId, true); }} onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); commit(); } if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); revision.current = Symbol(); draftRef.current = value === undefined || Number.isNaN(value) ? '' : String(value); dirtyRef.current = false; scope?.cache.delete(cacheKey); setDraft(draftRef.current); setDirty(false); setError(''); report(reportId, false); scope?.onDraftStateChange?.(); } }} />
    {error ? <span id={`${id}-error`} className="ui-error" aria-live="polite">{error}</span> : dirty && <span className="ui-save-state" data-state={saving ? 'pending' : 'dirty'}>{saving ? 'Сохраняется…' : 'Не применено'}</span>}</label>;
  return step === undefined ? field : <div className="mx-stepper">
    <button type="button" disabled={disabled || steppedValue(-1) === null} aria-label={`Уменьшить ${label.toLowerCase()}`} onClick={() => adjust(-1)}>−</button>
    {field}
    <button type="button" disabled={disabled || steppedValue(1) === null} aria-label={`Увеличить ${label.toLowerCase()}`} onClick={() => adjust(1)}>+</button>
  </div>;
}
export function TableRegion({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const measure = () => { const element = ref.current; setOverflow(!!element && element.scrollWidth > element.clientWidth + 1); };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (ref.current) observer?.observe(ref.current);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [children]);
  return <><div ref={ref} className="mx-table-region ui-table-region" role="region" aria-label={label} aria-describedby={overflow ? id : undefined} tabIndex={0}>{children}</div>
    {overflow && <p id={id} className="ui-help">Таблица шире области. Прокрутите её по горизонтали; с клавиатуры используйте стрелки.</p>}</>;
}
export function Provisional() { return <span className="ui-status ui-status--provisional">≈ Предварительно (PROVISIONAL)</span>; }
export function ErrorMessage({ error }: { error: string }) { return error ? <p className="ui-alert ui-alert--danger" role="alert">{error}</p> : null; }
