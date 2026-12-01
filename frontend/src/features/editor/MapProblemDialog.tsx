import { useEffect, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { MAP_MUDA, type MapProblemFields } from './mapProblems';
import './map-problems.css';

export type MapProblemGuard = (action: () => void) => void;
interface Props {
  objectTitle: string | undefined;
  readOnly?: boolean;
  onClose(): void;
  onSave(fields: MapProblemFields): Promise<void>;
  onSaved(): void;
  onGuardChange(guard: MapProblemGuard | null): void;
}
export function MapProblemDialog({ objectTitle, readOnly = false, onClose, onSave, onSaved, onGuardChange }: Props) {
  const [fields, setFields] = useState<MapProblemFields>({ observation: '', mudaType: '', hypothesis: '' });
  const [submitted, setSubmitted] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const observation = useRef<HTMLTextAreaElement>(null), muda = useRef<HTMLSelectElement>(null);
  const continueButton = useRef<HTMLButtonElement>(null);
  const saving = useRef(false), pending = useRef<(() => void) | null>(null);
  const lifecycle = useRef({ active: false, generation: 0 });
  const dirty = Boolean(fields.observation || fields.mudaType || fields.hypothesis);
  const invalidObservation = !fields.observation.trim() || fields.observation.trim().length > 10000;
  const invalidMuda = !MAP_MUDA.includes(fields.mudaType as typeof MAP_MUDA[number]);
  const request = useRef<MapProblemGuard>(() => {});
  request.current = action => {
    if (!lifecycle.current.active || saving.current) return;
    if (!dirty) { action(); return; }
    pending.current = action; setConfirming(true);
  };
  useEffect(() => {
    lifecycle.current.active = true;
    lifecycle.current.generation++;
    return () => {
      lifecycle.current.active = false;
      lifecycle.current.generation++;
      saving.current = false;
      pending.current = null;
    };
  }, []);
  useEffect(() => { onGuardChange(action => request.current(action)); return () => onGuardChange(null); }, [onGuardChange]);
  useEffect(() => { observation.current?.focus(); }, []);
  useEffect(() => { if (confirming) continueButton.current?.focus(); else if (submitted && !invalidObservation && invalidMuda) muda.current?.focus(); else observation.current?.focus(); }, [confirming]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const resume = () => { pending.current = null; setConfirming(false); };
  const close = () => { if (saving.current) return; if (confirming) resume(); else request.current(onClose); };
  const save = async (then?: () => void) => {
    if (!lifecycle.current.active || saving.current) return;
    setSubmitted(true);
    if (invalidObservation || invalidMuda) {
      pending.current = null; setConfirming(false);
      (invalidObservation ? observation.current : muda.current)?.focus(); return;
    }
    if (readOnly || objectTitle === undefined) { setError(readOnly ? 'Создание недоступно в режиме просмотра.' : 'Объект удалён. Новую проблему сохранить нельзя.'); setConfirming(false); pending.current = null; return; }
    const generation = lifecycle.current.generation;
    const current = () => lifecycle.current.active && lifecycle.current.generation === generation;
    saving.current = true; setBusy(true); setError('');
    try {
      await onSave(fields);
      if (!current()) return;
      onSaved();
      if (current()) then?.();
    } catch (caught) {
      if (!current()) return;
      setError(caught instanceof Error ? caught.message : 'Не удалось сохранить проблему.'); pending.current = null; setConfirming(false);
    } finally {
      if (current()) { saving.current = false; setBusy(false); }
    }
  };
  return <Dialog title="Зафиксировать проблему" onClose={close} busy={busy}><div className="map-problem-content" aria-busy={busy}>
    <p className="map-problem-object">{objectTitle ?? 'Объект удалён'}</p>
    {confirming ? <section aria-label="Несохранённая проблема"><h3>Сохранить введённую проблему?</h3><p>В форме есть несохранённый ввод.</p>
      <div className="map-problem-actions"><button type="button" ref={continueButton} disabled={busy} onClick={resume}>Продолжить ввод</button><button type="button" disabled={busy} className="primary" onClick={() => void save(pending.current ?? undefined)}>{busy ? 'Сохраняем…' : 'Сохранить и перейти'}</button><button type="button" disabled={busy} onClick={() => { const action = pending.current; pending.current = null; action?.(); }}>Сбросить и перейти</button></div>
    </section> : <form noValidate onSubmit={event => { event.preventDefault(); void save(); }}>
      <fieldset disabled={busy || readOnly} className="map-problem-fields"><legend className="sr-only">Новая проблема</legend>
        <label className="field" htmlFor="map-problem-muda">Вид потери (Muda)<select ref={muda} id="map-problem-muda" value={fields.mudaType} aria-invalid={submitted && invalidMuda} aria-describedby={submitted && invalidMuda ? 'map-problem-muda-error' : undefined} onChange={event => setFields({ ...fields, mudaType: event.target.value as MapProblemFields['mudaType'] })}><option value="">Выберите вид потери</option>{MAP_MUDA.map(value => <option key={value}>{value}</option>)}</select></label>
        {submitted && invalidMuda && <p className="error-text" id="map-problem-muda-error">Выберите вид потери.</p>}
        <label className="field" htmlFor="map-problem-observation">Наблюдение<textarea id="map-problem-observation" ref={observation} rows={4} maxLength={10000} value={fields.observation} aria-invalid={submitted && invalidObservation} aria-describedby={submitted && invalidObservation ? 'map-problem-observation-error' : undefined} onChange={event => setFields({ ...fields, observation: event.target.value })} /></label>
        {submitted && invalidObservation && <p className="error-text" id="map-problem-observation-error">Опишите наблюдение: от 1 до 10 000 символов.</p>}
        <label className="field">Предполагаемая причина (необязательно)<textarea rows={2} maxLength={10000} value={fields.hypothesis} aria-describedby="map-problem-hypothesis-help" onChange={event => setFields({ ...fields, hypothesis: event.target.value })} /></label><p id="map-problem-hypothesis-help" className="muted">Гипотеза, не установленный корень.</p>
      </fieldset>
      {error && <p role="alert" className="error-text">{error}</p>}
      {objectTitle === undefined && <p role="status">Объект удалён. Ввод остаётся в форме, сохранить новую привязку нельзя.</p>}
      <div className="map-problem-actions"><button type="submit" className="primary" disabled={busy || readOnly || objectTitle === undefined}>{busy ? 'Сохраняем…' : error ? 'Повторить' : 'Сохранить черновик'}</button><button type="button" disabled={busy} onClick={close}>Отмена</button></div>
    </form>}
  </div></Dialog>;
}
