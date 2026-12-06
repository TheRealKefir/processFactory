import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import './dialog.css';

interface Props {
  title: string;
  onClose(): void;
  children: ReactNode;
  wide?: boolean;
  busy?: boolean;
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
}

/** Native modal with one close boundary and a stable return destination. */
export function Dialog({ title, onClose, children, wide = false, busy = false, className = '', initialFocusRef }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    const initial = initialFocusRef?.current ?? dialog?.querySelector<HTMLElement>(
      '.ui-dialog__body :is(input:not([type="hidden"]),select,textarea):not(:disabled):not([readonly]), .ui-dialog__body [autofocus]',
    ) ?? titleRef.current;
    initial?.focus();
    return () => {
      dialog?.close();
      const fallback = document.querySelector<HTMLElement>('[data-workspace-heading], [data-object-list], main h1[tabindex]');
      const closedDetails = previous?.closest('details:not([open])');
      if (closedDetails) closedDetails.querySelector('summary')?.focus();
      else if (previous?.isConnected && previous !== document.body && !previous.closest('[hidden]')) previous.focus();
      else fallback?.focus();
    };
  }, []);
  const close = () => { if (!busy) onClose(); };
  return <dialog ref={ref} className={`dialog ui-dialog${wide ? ' wide ui-dialog--wide' : ''}${className ? ` ${className}` : ''}`}
    aria-labelledby={titleId} aria-busy={busy}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <header className="ui-dialog__header">
      <h2 id={titleId} ref={titleRef} tabIndex={-1}>{title}</h2>
      <button className="ui-button ui-button--icon" type="button" onClick={close} disabled={busy} aria-label="Закрыть диалог">
        <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true"><path d="m5 5 10 10M15 5 5 15" /></svg>
      </button>
    </header>
    <div className="ui-dialog__body">{children}</div>
  </dialog>;
}
