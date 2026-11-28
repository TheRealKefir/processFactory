import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';

export interface SharedNumericDraft { text: string; error: string; dirty: boolean }
export const NumericDraftContext = createContext<{ scope: string; cache: Map<string, SharedNumericDraft> } | null>(null);
export const NumericDraftProvider = NumericDraftContext.Provider;
interface Props {
  label: string;
  fieldKey?: string;
  value: number | null | undefined;
  onCommit(value: number | null): void | Promise<void>;
  min?: number;
  max?: number;
  integer?: boolean;
  optional?: boolean;
  disabled?: boolean;
  onValidity?(valid: boolean, fieldId?: string): void;
}

export function NumericField({ label, fieldKey, value, onCommit, min, max, integer = false, optional = false,
  disabled = false, onValidity }: Props) {
  const id = useId();
  const scope = useContext(NumericDraftContext);
  const fieldId = scope ? `${scope.scope}:${fieldKey ?? label}` : id;
  const cached = scope?.cache.get(fieldId);
  const [draft, setDraft] = useState(cached?.text ?? (value == null ? '' : String(value)));
  const [dirty, setDirty] = useState(cached?.dirty ?? false);
  const [error, setError] = useState(cached?.error ?? '');
  const validity = useRef(onValidity);
  const mounted = useRef(true);
  const revision = useRef(0);
  const pendingRevision = useRef<number | null>(null);
  validity.current = onValidity;

  useEffect(() => { if (!dirty) setDraft(value == null ? '' : String(value)); }, [value, dirty]);
  useEffect(() => {
    mounted.current = true;
    if (cached?.dirty) validity.current?.(false, fieldId);
    return () => { mounted.current = false; if (!scope?.cache.get(fieldId)?.dirty) validity.current?.(true, fieldId); };
  }, [fieldId, scope?.cache]);
  useEffect(() => {
    if (dirty) scope?.cache.set(fieldId, { text: draft, error, dirty });
    else scope?.cache.delete(fieldId);
  }, [fieldId, scope?.cache, dirty, draft, error]);

  const report = (valid: boolean) => validity.current?.(valid, fieldId);
  const parse = (text: string) => {
    if (!text.trim()) return optional ? null : undefined;
    const number = Number(text.replace(',', '.'));
    return Number.isFinite(number) && (!integer || Number.isSafeInteger(number))
      && (min === undefined || number >= min) && (max === undefined || number <= max) ? number : undefined;
  };
  const commit = async () => {
    if (pendingRevision.current === revision.current) return;
    const number = parse(draft);
    if (number === undefined) {
      setError(`Введите ${integer ? 'целое ' : ''}число${min !== undefined ? ` не меньше ${min}` : ''}${max !== undefined ? ` и не больше ${max}` : ''}.`);
      report(false); return;
    }
    setError('');
    if (number === value) { setDirty(false); report(true); return; }
    const savingRevision = revision.current;
    pendingRevision.current = savingRevision;
    report(false);
    try {
      await onCommit(number);
      if (!mounted.current || revision.current !== savingRevision) return;
      setDirty(false); report(true);
    } catch (caught) {
      if (!mounted.current || revision.current !== savingRevision) return;
      setError(caught instanceof Error ? caught.message : 'Не удалось сохранить значение.'); report(false);
    } finally { if (pendingRevision.current === savingRevision) pendingRevision.current = null; }
  };

  return <label className="field" htmlFor={id}><span id={`${id}-label`}>{label}</span>
    <input id={id} aria-labelledby={`${id}-label`} inputMode={integer ? 'numeric' : 'decimal'} type="text" value={draft}
      disabled={disabled} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
      onChange={event => {
        const text = event.currentTarget.value;
        revision.current++; setDraft(text); setDirty(true);
        setError(parse(text) === undefined ? 'Некорректное число. Изменения ещё не применены.' : ''); report(false);
      }} onBlur={() => void commit()} onKeyDown={event => {
        if (event.key === 'Enter') { event.preventDefault(); void commit(); }
      }} />
    {error ? <span id={`${id}-error`} className="error-text">{error}</span> : null}
  </label>;
}
