import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProcessSheet, ValidationDiagnostic } from '../../types/domain';

interface Props {
  sheet: ProcessSheet;
  items: ValidationDiagnostic[];
  onSelectEntity: (entityId: string) => void;
  onClose: () => void;
}

type FilterMode = 'all' | 'error' | 'warning';

function resolveEntityLabel(sheet: ProcessSheet, entityId?: string): string | null {
  if (!entityId) return null;
  const node = sheet.nodes.find(n => n.id === entityId);
  if (node) return node.title;
  const group = sheet.groups.find(g => g.id === entityId);
  if (group) return group.code ? `${group.code} · ${group.title}` : group.title;
  const edge = sheet.edges.find(e => e.id === entityId);
  if (edge) {
    const from = resolveEntityLabel(sheet, edge.from) ?? 'Источник';
    const to = resolveEntityLabel(sheet, edge.to) ?? 'Получатель';
    return `${from} → ${to}`;
  }
  const sticky = sheet.stickies.find(s => s.id === entityId);
  if (sticky) return sticky.title?.trim() || sticky.text.slice(0, 40) || 'Заметка';
  return null;
}

function SeverityIcon({ severity }: { severity: ValidationDiagnostic['severity'] }) {
  if (severity === 'error') {
    return (
      <svg className="diag-row__icon diag-row__icon--error" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-label="Ошибка">
        <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 4.6v4.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="8" cy="11.4" r="0.85" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="diag-row__icon diag-row__icon--warning" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-label="Предупреждение">
      <path d="M8 2.2 14.3 13H1.7L8 2.2Z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
      <path d="M8 6.2v3.3" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      <circle cx="8" cy="11.3" r="0.8" fill="currentColor" />
    </svg>
  );
}

export function DiagnosticsWindow({ sheet, items, onSelectEntity, onClose }: Props) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const initialWidth = Math.min(560, Math.max(340, vw - 40));
  const initialHeight = Math.min(420, Math.max(240, vh - 180));

  const [bounds, setBounds] = useState(() => ({
    x: Math.max(16, Math.round((vw - initialWidth) / 2)),
    y: Math.min(116, Math.max(16, Math.round((vh - initialHeight) / 4))),
    w: initialWidth,
    h: initialHeight,
  }));
  const [expanded, setExpanded] = useState(false);
  const savedBounds = useRef(bounds);
  const [filter, setFilter] = useState<FilterMode>('all');

  const counts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const item of items) {
      if (item.severity === 'error') errors += 1;
      else if (item.severity === 'warning') warnings += 1;
    }
    return { total: items.length, errors, warnings };
  }, [items]);

  const sortedAndFiltered = useMemo(() => {
    const rank = (s: ValidationDiagnostic['severity']) => (s === 'error' ? 0 : s === 'warning' ? 1 : 2);
    return items
      .filter(item => (filter === 'all' ? true : item.severity === filter))
      .slice()
      .sort((a, b) => rank(a.severity) - rank(b.severity));
  }, [items, filter]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const startDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { ...bounds };

    const onMove = (moveEvent: PointerEvent) => {
      const curVw = window.innerWidth;
      const curVh = window.innerHeight;
      const nextX = Math.min(Math.max(8, origin.x + (moveEvent.clientX - startX)), Math.max(8, curVw - 180));
      const nextY = Math.min(Math.max(8, origin.y + (moveEvent.clientY - startY)), Math.max(8, curVh - 52));
      setBounds(prev => ({ ...prev, x: nextX, y: nextY }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const startResize = (axis: 'both' | 'x' | 'y') => (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { ...bounds };
    setExpanded(false);

    const onMove = (moveEvent: PointerEvent) => {
      const curVw = window.innerWidth;
      const curVh = window.innerHeight;
      const maxW = Math.max(340, curVw - origin.x - 12);
      const maxH = Math.max(200, curVh - origin.y - 12);
      const nextW = axis === 'y' ? origin.w : Math.min(maxW, Math.max(340, origin.w + (moveEvent.clientX - startX)));
      const nextH = axis === 'x' ? origin.h : Math.min(maxH, Math.max(200, origin.h + (moveEvent.clientY - startY)));
      setBounds(prev => ({ ...prev, w: nextW, h: nextH }));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const toggleExpand = () => {
    const curVw = window.innerWidth;
    const curVh = window.innerHeight;
    if (!expanded) {
      savedBounds.current = bounds;
      const w = Math.min(840, Math.max(360, curVw - 48));
      const h = Math.min(600, Math.max(280, curVh - 96));
      setBounds({
        x: Math.max(16, Math.round((curVw - w) / 2)),
        y: Math.max(24, Math.round((curVh - h) / 2)),
        w,
        h,
      });
      setExpanded(true);
    } else {
      setBounds(savedBounds.current);
      setExpanded(false);
    }
  };

  return (
    <section
      className="diagnostics diag-window"
      aria-label="Диагностика"
      style={{
        left: `${bounds.x}px`,
        top: `${bounds.y}px`,
        width: `${bounds.w}px`,
        height: `${bounds.h}px`,
      }}
    >
      <div className="diag-window__header" onPointerDown={startDrag} title="Перетащите окно за заголовок">
        <h2>Проблемы и предупреждения</h2>
        <div className="diag-window__controls">
          <button
            type="button"
            className="diag-window__icon-btn"
            onClick={toggleExpand}
            aria-label={expanded ? 'Восстановить размер окна' : 'Увеличить окно диагностики'}
            title={expanded ? 'Обычный размер' : 'Развернуть'}
          >
            {expanded ? '⤡' : '⤢'}
          </button>
          <button
            type="button"
            className="diag-window__icon-btn"
            onClick={onClose}
            aria-label="Закрыть диагностику"
            title="Закрыть (Esc)"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="diag-window__tabs" role="tablist" aria-label="Фильтр диагностики">
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          className={filter === 'all' ? 'is-active' : ''}
          onClick={() => setFilter('all')}
        >
          Все <span>{counts.total}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'error'}
          className={filter === 'error' ? 'is-active' : ''}
          onClick={() => setFilter('error')}
        >
          Ошибки <span className="count-error">{counts.errors}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'warning'}
          className={filter === 'warning' ? 'is-active' : ''}
          onClick={() => setFilter('warning')}
        >
          Предупреждения <span className="count-warning">{counts.warnings}</span>
        </button>
      </div>

      <div className="diag-window__body">
        {sortedAndFiltered.length === 0 ? (
          <p className="diag-window__empty">
            {counts.total === 0 ? 'Ошибок и предупреждений нет.' : 'В этой категории записей нет.'}
          </p>
        ) : (
          <ul className="diag-window__list">
            {sortedAndFiltered.map((item, index) => {
              const targetId = item.entityIds[0];
              const entityLabel = resolveEntityLabel(sheet, targetId);
              return (
                <li key={`${item.code}-${targetId ?? index}-${index}`} className="diag-row">
                  <button
                    type="button"
                    className={`diag-row__btn${item.severity === 'error' ? ' error-text' : ''}`}
                    onClick={() => {
                      if (targetId) onSelectEntity(targetId);
                    }}
                    disabled={!targetId}
                    title={targetId ? 'Нажмите, чтобы выделить объект на схеме' : undefined}
                  >
                    <SeverityIcon severity={item.severity} />
                    <span className="diag-row__content">
                      <span className="diag-row__message">{item.messageRu}</span>
                      {entityLabel && <span className="diag-row__entity">{entityLabel}</span>}
                    </span>
                    {targetId && <span className="diag-row__chevron" aria-hidden="true">›</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="diag-window__resize-e" onPointerDown={startResize('x')} aria-hidden="true" />
      <div className="diag-window__resize-s" onPointerDown={startResize('y')} aria-hidden="true" />
      <div className="diag-window__resize-se" onPointerDown={startResize('both')} title="Изменить размер" aria-hidden="true" />
    </section>
  );
}
