import { useEffect, useRef, useState, type RefObject } from 'react';
import type { HierarchyFocus } from '../../hierarchy/types';
import type { ProcessSheet } from '../../types/domain';
import type { HierarchyView, HierarchyCrumb } from './hierarchyModel';
import type { HierarchyRequest, HierarchyDraftCache } from './HierarchyDialog';
import { WorkspaceMenu } from '../../app/WorkspaceMenu';
import './hierarchy.css';

interface Props {
  sheet: ProcessSheet;
  view: HierarchyView;
  path: HierarchyCrumb[];
  heading: RefObject<HTMLHeadingElement | null>;
  selected: string | null;
  readOnly: boolean;
  onSelect: (id: string, additive?: boolean) => void;
  onNavigate: (focus: HierarchyFocus) => void;
  onRequest: (request: HierarchyRequest) => void;
  onFlow: (id: string, trigger: HTMLButtonElement) => void;
  cache: HierarchyDraftCache;
  announcement: string;
  navigatorOpen?: boolean;
  onNavigatorChange?: (open: boolean) => void;
  paletteOpen?: boolean;
  onTogglePalette?: () => void;
  flatLabel?: string;
}

/** The path remains visible while objects and original flows open in a floating draggable/resizable tool window. */
export function HierarchyPanel({
  sheet,
  view,
  path,
  heading,
  selected,
  readOnly,
  onSelect,
  onNavigate,
  onRequest,
  onFlow,
  cache,
  announcement,
  navigatorOpen = true,
  onNavigatorChange,
  paletteOpen = true,
  onTogglePalette,
  flatLabel,
}: Props) {
  const [tab, setTab] = useState<'objects' | 'flows'>('objects');
  const [search, setSearch] = useState('');

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const initW = Math.min(430, Math.max(320, vw - 40));
  const initH = Math.min(480, Math.max(260, vh - 180));

  const [bounds, setBounds] = useState(() => ({
    x: Math.min(Math.max(16, 92), Math.max(16, vw - initW - 16)),
    y: Math.min(126, Math.max(16, Math.round((vh - initH) / 4))),
    w: initW,
    h: initH,
  }));
  const [expanded, setExpanded] = useState(false);
  const savedBounds = useRef(bounds);

  useEffect(() => {
    if (!navigatorOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onNavigatorChange?.(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigatorOpen, onNavigatorChange]);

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
      const maxW = Math.max(320, curVw - origin.x - 12);
      const maxH = Math.max(220, curVh - origin.y - 12);
      const nextW = axis === 'y' ? origin.w : Math.min(maxW, Math.max(320, origin.w + (moveEvent.clientX - startX)));
      const nextH = axis === 'x' ? origin.h : Math.min(maxH, Math.max(220, origin.h + (moveEvent.clientY - startY)));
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
      const w = Math.min(760, Math.max(360, curVw - 48));
      const h = Math.min(620, Math.max(300, curVh - 96));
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

  const focus = view.projection.focus;
  const current = path.at(-1)!;
  const target = focus.kind === 'container' ? sheet.hierarchy?.containers.find(c => c.id === focus.containerId) : undefined;
  const title = flatLabel ?? (focus.kind === 'group' ? `Действия РМ: ${current.title}` : current.title);
  const visiblePath = path.length > 4 ? [path[0]!, ...path.slice(-2)] : path;
  const objects = (
    flatLabel
      ? [...sheet.groups.map(group => ({ ...group, kind: 'group' as const })), ...sheet.nodes.filter(node => sheet.viewLevel === 'steps' || node.kind !== 'step')]
      : view.objects
  ).filter(object => `${object.title} ${object.id}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
  const physicalTitle = (id: string) => [...sheet.groups, ...sheet.nodes].find(n => n.id === id)?.title ?? id;

  return (
    <>
      <div className="hierarchy-pathbar">
        {!paletteOpen && onTogglePalette && (
          <button
            type="button"
            className="hierarchy-templates-toggle"
            onClick={onTogglePalette}
            title="Развернуть панель шаблонов"
          >
            Шаблоны ▸
          </button>
        )}
        <button
          type="button"
          className="hierarchy-objects-toggle"
          aria-expanded={navigatorOpen}
          aria-controls="editor-navigator"
          onClick={() => onNavigatorChange?.(!navigatorOpen)}
        >
          Объекты <span aria-hidden="true">{view.objects.length}</span>
        </button>
        <nav aria-label="Путь процесса" className="hierarchy-path">
          {path.length > 1 && (
            <button
              className="hierarchy-up"
              type="button"
              aria-label="На уровень выше"
              title="Вернуться на уровень выше"
              onClick={() => onNavigate(path.at(-2)!.focus)}
            >
              <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 15h6.5a4.5 4.5 0 0 0 0-9H5.5" />
                <path d="M9 3 5 6l4 3" />
              </svg>
            </button>
          )}
          {!flatLabel &&
            visiblePath.slice(0, -1).map(p => (
              <span className="hierarchy-crumb" key={p.id}>
                <button type="button" onClick={() => onNavigate(p.focus)}>
                  {p.title}
                </button>
                <span aria-hidden="true">/</span>
              </span>
            ))}
          <h1 ref={heading} data-workspace-heading tabIndex={-1}>
            {title}
          </h1>
        </nav>
        <WorkspaceMenu title="Путь" label={`Весь путь · ${path.length} уровней`} className="hierarchy-full-path">
          {path.map((p, i) => (
            <button type="button" key={p.id} aria-current={i === path.length - 1 ? 'location' : undefined} onClick={() => onNavigate(p.focus)}>
              {p.title}
            </button>
          ))}
        </WorkspaceMenu>
        <WorkspaceMenu title="Структура" label={`Структура текущего уровня: ${current.title}`}>
          <p>{current.title}</p>
          <button type="button" disabled={readOnly} onClick={() => onRequest({ kind: 'create', parentContainerId: target?.id ?? null })}>
            {target ? 'Создать вложенный контейнер' : 'Создать контейнер процесса'}
          </button>
          {target &&
            (['rename', 'replace_membership', 'reparent', 'dissolve'] as const).map((kind, i) => (
              <button type="button" key={kind} disabled={readOnly} onClick={() => onRequest({ kind, containerId: target.id })}>
                {['Переименовать', 'Изменить состав', 'Изменить родителя', 'Расформировать'][i]}
              </button>
            ))}
          {!!cache.size && (
            <button type="button" disabled={readOnly} onClick={() => onRequest([...cache.values()][0]!.request)}>
              Восстановить незавершённый ввод
            </button>
          )}
        </WorkspaceMenu>
      </div>
      {announcement && (
        <p className="editor-announcement" role="status">
          {announcement}
        </p>
      )}
      {!view.projection.isValid && (
        <p className="editor-announcement ui-alert ui-alert--danger" role="alert">
          Некорректная иерархия. Показана плоская схема только для просмотра. Экспорт исходного документа доступен в меню проекта.
        </p>
      )}
      <aside
        id="editor-navigator"
        className="hierarchy-panel diag-window objects-window"
        aria-label="Навигатор редактора"
        hidden={!navigatorOpen}
        style={{
          left: `${bounds.x}px`,
          top: `${bounds.y}px`,
          width: `${bounds.w}px`,
          height: `${bounds.h}px`,
        }}
      >
        <div className="diag-window__header" onPointerDown={startDrag} title="Перетащите окно за заголовок">
          <h2>Объекты уровня</h2>
          <div className="diag-window__controls">
            <button
              type="button"
              className="diag-window__icon-btn"
              onClick={toggleExpand}
              aria-label={expanded ? 'Восстановить размер окна' : 'Увеличить окно объектов'}
              title={expanded ? 'Обычный размер' : 'Развернуть'}
            >
              {expanded ? '⤡' : '⤢'}
            </button>
            <button
              type="button"
              className="diag-window__icon-btn"
              onClick={() => onNavigatorChange?.(false)}
              aria-label="Закрыть список объектов"
              title="Закрыть (Esc)"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="diag-window__tabs" role="tablist" aria-label="Навигатор">
          <button
            id="navigator-objects-tab"
            type="button"
            role="tab"
            aria-controls="navigator-objects"
            aria-selected={tab === 'objects'}
            className={tab === 'objects' ? 'is-active' : ''}
            tabIndex={tab === 'objects' ? 0 : -1}
            onClick={() => setTab('objects')}
            onKeyDown={e => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault();
                setTab('flows');
                document.getElementById('navigator-flows-tab')?.focus();
              }
            }}
          >
            Объекты <span aria-hidden="true">{view.objects.length}</span>
          </button>
          <button
            id="navigator-flows-tab"
            type="button"
            role="tab"
            aria-controls="navigator-flows"
            aria-selected={tab === 'flows'}
            className={tab === 'flows' ? 'is-active' : ''}
            tabIndex={tab === 'flows' ? 0 : -1}
            onClick={() => setTab('flows')}
            onKeyDown={e => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault();
                setTab('objects');
                document.getElementById('navigator-objects-tab')?.focus();
              }
            }}
          >
            Потоки <span aria-hidden="true">{view.flows.length}</span>
          </button>
        </div>

        <div className="diag-window__body">
          <section id="navigator-objects" role="tabpanel" aria-labelledby="navigator-objects-tab" hidden={tab !== 'objects'}>
            <div className="objects-window__search">
              <label className="sr-only" htmlFor="navigator-search-input">
                Поиск объектов
              </label>
              <input
                id="navigator-search-input"
                type="search"
                placeholder="Поиск объектов…"
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
            </div>
            {!objects.length ? (
              <p className="diag-window__empty">{focus.kind === 'group' ? 'Действия РМ ещё не заданы.' : 'На этом уровне пока нет объектов.'}</p>
            ) : (
              <ul className="hierarchy-object-list">
                {objects.map(object => (
                  <li className={`hierarchy-object-row${selected === object.id ? ' is-selected' : ''}`} key={object.id}>
                    <button
                      type="button"
                      className="hierarchy-object-row__select"
                      aria-label={`${object.kind === 'container' ? 'Процесс · ' : object.kind === 'group' ? 'РМ · ' : ''}${object.title}`}
                      aria-pressed={selected === object.id}
                      onClick={e => onSelect(object.id, e.shiftKey)}
                    >
                      <strong>{object.title}</strong>
                      <small>{object.kind === 'container' ? `Процесс · ${object.memberCount} объектов` : object.kind === 'group' ? 'Рабочее место' : 'Объект'}</small>
                    </button>
                    {(object.kind === 'container' || object.kind === 'group') && (
                      <button
                        type="button"
                        className="hierarchy-object-row__open"
                        data-hierarchy-trigger={`open:${object.id}`}
                        aria-label={object.kind === 'container' ? `Открыть процесс ${object.title}` : `Открыть действия РМ ${object.title}`}
                        onClick={() => onNavigate(object.kind === 'container' ? { kind: 'container', containerId: object.id } : { kind: 'group', groupId: object.id })}
                      >
                        Открыть
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {focus.kind === 'group' && <p className="objects-window__note">Пунктир — порядок действий внутри рабочего места.</p>}
          </section>

          <section id="navigator-flows" role="tabpanel" aria-labelledby="navigator-flows-tab" hidden={tab !== 'flows'}>
            {!view.flows.length ? (
              <p className="diag-window__empty">На этом уровне нет видимых потоков.</p>
            ) : (
              <div className="hierarchy-flow-list">
                {['Вход', 'На уровне', 'Выход'].map(direction =>
                  view.flows
                    .filter(flow => flow.direction === direction)
                    .map(({ edge, binding, direction: label }) => (
                      <div className="hierarchy-flow-row" key={edge.id}>
                        <div className="hierarchy-flow-row__info">
                          <strong>
                            {physicalTitle(edge.from)} → {physicalTitle(edge.to)}
                          </strong>
                          <span>
                            {label} · {edge.method}
                          </span>
                          {binding && <small>{binding}</small>}
                        </div>
                        <button type="button" className="hierarchy-object-row__open" data-hierarchy-flow={edge.id} onClick={event => onFlow(edge.id, event.currentTarget)}>
                          Свойства
                        </button>
                      </div>
                    )),
                )}
              </div>
            )}
          </section>
        </div>

        <div className="diag-window__resize-e" onPointerDown={startResize('x')} aria-hidden="true" />
        <div className="diag-window__resize-s" onPointerDown={startResize('y')} aria-hidden="true" />
        <div className="diag-window__resize-se" onPointerDown={startResize('both')} title="Изменить размер" aria-hidden="true" />
      </aside>
    </>
  );
}
