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
export function NumberField({ label, fieldKey, value, onCommit, min = 0, max = Number.MAX_SAFE_INTEGER, integer = false, disabled = false }: {
  label: string; fieldKey?: string; value: number | undefined; onCommit(value: number): void | Promise<void>; min?: number; max?: number; integer?: boolean; disabled?: boolean;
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
  const mounted = useRef(true);
  const revision = useRef(cached?.revision ?? Symbol());
  const pendingRevision = useRef<symbol | null>(null);
  useNumericDraftAcknowledgement(scope?.cache, cacheKey, savedRevision => {
    if (revision.current === savedRevision) { setDirty(false); setError(''); report(reportId, false); }
  });
  useEffect(() => { if (!dirty) setDraft(value === undefined || Number.isNaN(value) ? '' : String(value)); }, [value, dirty]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; if (!scope?.cache.get(cacheKey)?.dirty) report(reportId, false); }; }, [cacheKey, reportId, report, scope?.cache]);
  useEffect(() => { if (dirty) report(reportId, true); }, [dirty, reportId, report]);
  useEffect(() => { if (dirty) scope?.cache.set(cacheKey, { text: draft, dirty, error, revision: revision.current }); else scope?.cache.delete(cacheKey); }, [cacheKey, draft, dirty, error, scope]);
  const commit = async () => {
    if (!dirty || pendingRevision.current === revision.current) return;
    const parsed = parseNumericDraft(draft, min, max, integer);
    if (!parsed.ok) { setError(parsed.message); report(reportId, true); return; }
    const savingRevision = revision.current;
    pendingRevision.current = savingRevision; setError('');
    try {
      await onCommit(parsed.value);
      const acknowledged = acknowledgeNumericDraft(scope?.cache, cacheKey, { text: draft, revision: savingRevision });
      if (acknowledged) { report(reportId, false); scope?.onDraftStateChange?.(); }
      if (!mounted.current || revision.current !== savingRevision) return;
      setDirty(false); if (!acknowledged) report(reportId, false);
    } catch (caught) {
      if (!mounted.current || revision.current !== savingRevision) return;
      setError(caught instanceof Error ? caught.message : 'Не удалось сохранить значение.'); report(reportId, true);
    } finally { if (pendingRevision.current === savingRevision) pendingRevision.current = null; }
  };
  return <label className="mx-field" htmlFor={id}><span id={`${id}-label`}>{label}</span><input id={id} aria-labelledby={`${id}-label`} value={draft} inputMode={integer ? 'numeric' : 'decimal'}
    disabled={disabled} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
    onChange={event => { revision.current = Symbol(); setDraft(event.target.value); setDirty(true); const parsed = parseNumericDraft(event.target.value, min, max, integer);
      setError(parsed.ok ? '' : parsed.message); report(reportId, true); }} onBlur={commit}
    onKeyDown={event => { if (event.key === 'Enter') void commit(); if (event.key === 'Escape') { revision.current = Symbol(); setDraft(value === undefined || Number.isNaN(value) ? '' : String(value)); setDirty(false); setError(''); report(reportId, false); } }} />
    {error && <span id={`${id}-error`} className="mx-error">{error}</span>}</label>;
}
export function TableRegion({ label, children }: { label: string; children: ReactNode }) {
  return <div className="mx-table-region" role="region" aria-label={label} tabIndex={0}>{children}</div>;
}
export function Provisional() { return <span className="mx-provisional">≈ Предварительно (PROVISIONAL)</span>; }
export function ErrorMessage({ error }: { error: string }) { return error ? <p className="mx-alert mx-danger" role="alert">{error}</p> : null; }
