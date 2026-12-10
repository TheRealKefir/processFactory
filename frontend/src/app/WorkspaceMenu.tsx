import { useEffect, useId, useRef, type ReactNode } from 'react';

/** Native disclosure with one keyboard owner; closes automatically on mouse leave, outside click, or when another menu opens. */
export function WorkspaceMenu({ title, label, children, className = '' }: { title: string; label?: string; children: ReactNode; className?: string }) {
  const id = useId();
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const closeTimer = useRef<number | null>(null);

  const clearTimer = () => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  };

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const el = detailsRef.current;
      if (el?.open && event.target instanceof Node && !el.contains(event.target)) {
        clearTimer();
        el.open = false;
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      clearTimer();
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, []);

  return (
    <details
      ref={detailsRef}
      className={`ui-menu ${className}`}
      onToggle={event => {
        const current = event.currentTarget;
        if (!current.open) {
          clearTimer();
          return;
        }
        document.querySelectorAll<HTMLDetailsElement>('details.ui-menu[open]').forEach(other => {
          if (other !== current) other.open = false;
        });
      }}
      onMouseEnter={() => {
        clearTimer();
      }}
      onMouseLeave={() => {
        const el = detailsRef.current;
        if (!el?.open) return;
        clearTimer();
        closeTimer.current = window.setTimeout(() => {
          if (detailsRef.current) detailsRef.current.open = false;
          closeTimer.current = null;
        }, 120);
      }}
      onKeyDown={event => {
        const menu = event.currentTarget;
        const items = [...menu.querySelectorAll<HTMLElement>('[data-menu-action]:not(:disabled),button:not(:disabled),[role="menuitemradio"]:not(:disabled)')];
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          clearTimer();
          menu.open = false;
          menu.querySelector('summary')?.focus();
        }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !items.length) return;
        event.preventDefault();
        event.stopPropagation();
        menu.open = true;
        const index = items.indexOf(document.activeElement as HTMLElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
        items[next]?.focus();
      }}
    >
      <summary className="ui-button ui-button--secondary" aria-label={label ?? title} aria-controls={id}>{title}</summary>
      <div
        id={id}
        className="ui-menu__content"
        onClick={event => {
          const btn = (event.target as HTMLElement).closest('button:not(:disabled)');
          if (btn && !btn.classList.contains('ui-submenu__trigger')) {
            clearTimer();
            event.currentTarget.closest('details')?.removeAttribute('open');
          }
        }}
      >
        {children}
      </div>
    </details>
  );
}
