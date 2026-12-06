import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { LossCase8D, ProcessSheet, SheetAnalysisResult } from '../../types/domain';
import { collectMapProblems, mapObjectTitle } from './mapProblems';
import {
  KpscLegend, WarehouseGlyph, WipPileGlyph, formatKpscNumber, getEdgeAnnotationLanes, getInitialWip, placeAnnotation,
} from './kpscSymbols';
import type { AnnotationBox } from './kpscSymbols';
import { bufferTimeText, type BufferPlaybackSlice } from './BufferPlayback';
import { placeBufferAnnotations, screenBoxToSvg, type BufferAnnotationPlacement } from './bufferPlaybackGeometry';
import { buildHierarchyView } from './hierarchyModel';
import type { HierarchyFocus } from '../../hierarchy/types';
import { projectValueStreamLayout } from './vsmLayout';
import './map-problems.css';
import './kpsc-symbols.css';

interface Props {
  toolMode?: CanvasToolMode;
  onToolModeChange?: (mode: CanvasToolMode) => void;
  onPlace?: (point: { x: number; y: number }) => void;
  hierarchyFocus?: HierarchyFocus;
  onOpenLevel?: (focus: HierarchyFocus) => void;
  bufferSlice?: BufferPlaybackSlice | null;
  onBufferAnnotationCount?: (key: string, count: number) => void;
  onProblemSelect?: (id: string) => void;
  losses?: LossCase8D[];
  sheet: ProcessSheet;
  viewLevelOverride?: ProcessSheet['viewLevel'];
  analysis: SheetAnalysisResult;
  selected: string | null;
  onSelect: (id: string, additive?: boolean) => void;
  selectedIds: string[];
  onMove: (id: string, x: number, y: number) => void;
  onConnect: (from: string, to: string) => void;
  readOnly: boolean;
  vsm: boolean;
  grid: boolean;
  connect: boolean;
  viewport: { x: number; y: number; scale: number };
  onViewport: (v: Props['viewport']) => void;
}

export type CanvasToolMode = 'select' | 'pan' | 'zoom' | 'place' | 'connect';

export function Canvas({
  sheet, viewLevelOverride, analysis, selected, selectedIds, onSelect, onMove, onConnect, readOnly, vsm, grid,
  connect, viewport, onViewport, losses = [], onProblemSelect, bufferSlice, onBufferAnnotationCount, hierarchyFocus, onOpenLevel,
  toolMode = connect ? 'connect' : 'select', onToolModeChange, onPlace,
}: Props) {
  const viewLevel = viewLevelOverride ?? sheet.viewLevel;
  const svg = useRef<SVGSVGElement>(null);
  const defsId = useId();
  const gridId = `${defsId}-grid`, arrowId = `${defsId}-arrow`;
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number; vx: number; vy: number } | null>(null);
  const [preview, setPreview] = useState<{ id: string; x: number; y: number } | null>(null);
  const didAutoFitVsm = useRef(false);
  const hierarchyView = hierarchyFocus ? buildHierarchyView(sheet, hierarchyFocus) : undefined;
  const objects = hierarchyView?.objects ?? [
    ...sheet.groups.map(group => ({ ...group, kind: 'group' as const, title: `${group.code} · ${group.title}` })),
    ...sheet.nodes.filter(node => viewLevel === 'steps' || node.kind !== 'step'),
  ];
  const layoutEntityIds = [
    ...objects.map(object => object.id),
    ...(hierarchyView?.ports.map(port => port.id) ?? []),
  ];
  const sourceLinks = hierarchyView
    ? hierarchyView.projection.materialLinks.map(link => ({ id: link.edgeId,
      from: link.from.kind === 'entity' ? link.from.entityId : link.from.portId,
      to: link.to.kind === 'entity' ? link.to.entityId : link.to.portId }))
    : sheet.edges.map(edge => ({ id: edge.id, from: edge.from, to: edge.to }));
  const vsmLayout = vsm ? projectValueStreamLayout(layoutEntityIds.map(id => ({ id })), sourceLinks) : undefined;
  const vsmPositions = new Map(vsmLayout?.nodes.map(node => [node.id, node]) ?? []);
  const materialLinks = new Map(hierarchyView?.projection.materialLinks.map(link => [link.edgeId, link]) ?? []);
  const hierarchyPorts = hierarchyView?.ports.map(port => ({ ...port, ...(vsmPositions.get(port.id) ?? {}) }));
  const position = (id: string) => {
    const object = objects.find(item => item.id === id);
    if (!object) return undefined;
    const arranged = vsmPositions.get(id);
    return { ...object, ...(arranged ? { x: arranged.x, y: arranged.y } : {}), ...(preview?.id === id ? preview : {}) };
  };
  const widthOf = (id: string) => objects.find(o=>o.id===id)?.kind==='container'?240:sheet.groups.find(group => group.id === id)?.w ?? 180;
  const heightOf = (id: string) => {
    const group = sheet.groups.find(item => item.id === id);
    const ports=hierarchyView?.ports.filter(p=>p.ownerId===id)??[];
    return Math.max(objects.find(o=>o.id===id)?.kind==='container'?100:group ? viewLevel === 'steps' ? group.h : 100 : 80,30+ports.length*24);
  };
  const pointAt = (clientX: number, clientY: number) => {
    const rect = svg.current!.getBoundingClientRect();
    return { x: (clientX - rect.left - viewport.x) / viewport.scale, y: (clientY - rect.top - viewport.y) / viewport.scale };
  };
  const point = (event: PointerEvent) => pointAt(event.clientX, event.clientY);
  const startPan = (event: PointerEvent<SVGSVGElement>) => {
    setPan({ x: event.clientX, y: event.clientY, vx: viewport.x, vy: viewport.y });
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const setToolMode = (mode: CanvasToolMode) => onToolModeChange?.(mode);
  const zoomAt = (clientX: number, clientY: number) => {
    const p = pointAt(clientX, clientY), rect = svg.current!.getBoundingClientRect();
    const scale = Math.min(3, viewport.scale * 1.25);
    const screenX = clientX - rect.left, screenY = clientY - rect.top;
    onViewport({ x: screenX - p.x * scale, y: screenY - p.y * scale, scale });
  };
  const placeAt = (clientX: number, clientY: number) => {
    if (readOnly || !onPlace) return;
    onPlace(pointAt(clientX, clientY));
    setToolMode('select');
  };
  const metrics = new Map(analysis.stationMetrics.map(metric => [metric.stationId, metric]));
  const buildLayout = (scale: number) => {
    const problems = [...collectMapProblems(losses, sheet)].flatMap(([id, items]) => {
      const object = position(id), edge = sheet.edges.find(item => item.id === id);
      if (object) return [{ id, items, x: object.x + widthOf(id) + 22 / scale, y: object.y + 18 / scale }];
      const a = edge && position(edge.from), b = edge && position(edge.to);
      if (!edge || !a || !b) return [];
      return [{ id, items, x: (a.x + widthOf(edge.from) + b.x) / 2, y: vsm ? Math.min(a.y, b.y) - 22 / scale : (a.y + b.y) / 2 + 40 - 30 / scale }];
    });
    const obstacles: AnnotationBox[] = [
      ...objects.map(item => ({ x: position(item.id)!.x, y: position(item.id)!.y, width: widthOf(item.id), height: heightOf(item.id) })),
      ...(hierarchyPorts?.map(port=>({x:port.x-8,y:port.y-12,width:200,height:28}))??[]),
      ...sheet.stickies.map(note => ({ x: note.x, y: note.y, width: 180, height: 90 })),
      ...problems.map(problem => ({ x: problem.x - 22 / scale, y: problem.y - 22 / scale, width: 44 / scale, height: 44 / scale })),
    ];
  const routes = !vsm && hierarchyView ? hierarchyView.links.map(link => ({ ...link, lane: 0 }))
    : (vsmLayout?.edges ?? sheet.edges.map(edge => ({ ...edge, parallelIndex: 0, parallelCount: 1 })))
      .flatMap(layoutEdge => {
        const edge = sheet.edges.find(item => item.id === layoutEdge.id);
        const fromId = materialLinks.get(layoutEdge.id)?.from;
        const toId = materialLinks.get(layoutEdge.id)?.to;
        const fromKey = fromId?.kind === 'entity' ? fromId.entityId : fromId?.portId ?? layoutEdge.from;
        const toKey = toId?.kind === 'entity' ? toId.entityId : toId?.portId ?? layoutEdge.to;
        const from = vsm ? vsmPositions.get(fromKey) : position(layoutEdge.from);
        const to = vsm ? vsmPositions.get(toKey) : position(layoutEdge.to);
        if (!edge || !from || !to) return [];
        const fromPort = hierarchyView?.ports.some(port => port.id === fromKey) ?? false;
        const toPort = hierarchyView?.ports.some(port => port.id === toKey) ?? false;
        const lane = layoutEdge.parallelIndex - (layoutEdge.parallelCount - 1) / 2;
        return [{ edge, ax: from.x + (fromPort ? 0 : widthOf(fromKey)), ay: from.y + (fromPort ? 0 : 40),
          bx: to.x, by: to.y + (toPort ? 0 : 40), lane }];
      });
    const anchors = routes.map(({edge,ax,ay,bx,by,lane}) => {
      const mx = (ax + bx) / 2 + lane * 14;
      const time = edge.timeValue === null || edge.timeUnit === null ? '—' : `${formatKpscNumber(edge.timeValue)} ${edge.timeUnit}`;
      const label = `${edge.method} · ${edge.batchSize} шт · ${time}`;
      const details = `Партия: ${formatKpscNumber(edge.batchSize)} шт · Время: ${time}`;
      const labelWidth = vsm ? Math.max(Math.max(edge.method.length, details.length) * 7.3 + 24, 44 / scale) : label.length * 7 + 20;
      return { edge, ax, ay, bx, by, mx, label, details, labelWidth };
    });
    const lanes = getEdgeAnnotationLanes(anchors.map(item => item.edge), anchors.map(item => ({ left: item.mx - item.labelWidth / 2, right: item.mx + item.labelWidth / 2 })));
    const calloutObstacles = [...obstacles];
    const edges = anchors.map((anchor, index) => {
      const { edge, ax, ay, bx, by, mx, label, details, labelWidth } = anchor;
      const annotationHeight = Math.max(44, 44 / scale);
      const callout = vsm ? placeAnnotation({ x: mx - labelWidth / 2, y: Math.min(ay, by) - 48 - annotationHeight - lanes[index]! * Math.max(48, annotationHeight + 8), width: labelWidth, height: annotationHeight }, calloutObstacles, 'above')
        : { x: mx - labelWidth / 2, y: Math.min(ay, by) - 73, width: labelWidth, height: 24 };
      if (vsm) calloutObstacles.push(callout);
      const quantity = vsm ? getInitialWip(sheet.shiftConfig.initialWipByEdge, edge.id) : undefined;
      const pileWidth = quantity === undefined ? 0 : Math.max(60 + `НЗП на старте: ${formatKpscNumber(quantity)} шт`.length * 7.3, 44 / scale);
      const pile = quantity === undefined ? undefined : placeAnnotation({ x: mx - pileWidth / 2, y: Math.max(ay, by) + 8, width: pileWidth, height: annotationHeight }, calloutObstacles, 'below');
      if (pile) calloutObstacles.push(pile);
      return { edge, ax, ay, bx, by, mx, label, details, callout, quantity, pile };
    });
    return { problems, obstacles, edges };
  };
  const { problems, edges } = buildLayout(viewport.scale);
  type BufferLabel = BufferAnnotationPlacement & { padding: number; textBox: AnnotationBox };
  const [bufferLayout, setBufferLayout] = useState<{ key: string; labels: BufferLabel[] }>({ key: '', labels: [] });
  const geometryKey = JSON.stringify([viewport, viewLevel, vsm, preview, problems.map(({ x, y }) => [x, y]), edges.map(({ ax, ay, bx, by }) => [ax, ay, bx, by])]);
  useLayoutEffect(() => {
    const element = svg.current;
    if (!element || !bufferSlice) return;
    let active = true;
    const measure = () => {
      if (!active) return;
      const bounds = element.getBoundingClientRect();
      const matrix = element.getScreenCTM?.() ?? { a: 1, b: 0, c: 0, d: 1, e: bounds.left, f: bounds.top };
      const viewportBox = screenBoxToSvg({ x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height }, matrix)
        ?? { x: 0, y: 0, width: 0, height: 0 };
      const textMetrics = new Map<string, { padding: number; textBox: AnnotationBox }>();
      const texts = new Map([...element.querySelectorAll<SVGTextElement>('[data-buffer-measure]')].map(text => [text.dataset.bufferMeasure, text]));
      const routes = new Map(edges.map(edge => [edge.edge.id, edge]));
      const requests = bufferSlice.rows.flatMap(row => {
        const text = texts.get(row.edgeId);
        const edge = routes.get(row.edgeId);
        if (!text?.getBBox || !edge) return [];
        const measured = text.getBBox(), font = Number.parseFloat(getComputedStyle(text).fontSize) || 12, padding = Math.max(8, font * 2 / 3);
        const textBox = { x: measured.x, y: measured.y, width: measured.width, height: measured.height };
        if (!measured.width || !measured.height) return [];
        textMetrics.set(row.edgeId, { padding, textBox });
        return [{ edgeId: row.edgeId, width: measured.width + padding * 2, height: measured.height + padding * 2,
          anchors: [[edge.mx, (edge.ay + edge.by) / 2], [(edge.ax + edge.mx) / 2, edge.ay], [(edge.mx + edge.bx) / 2, edge.by]]
            .map(([x, y]) => ({ x: viewport.x + x! * viewport.scale, y: viewport.y + y! * viewport.scale })) }];
      });
      const obstacles = [...element.querySelectorAll<SVGGraphicsElement>('.diagram-node,.diagram-sticky,.kpsc-annotation,.kpsc-wip'),
        ...element.parentElement!.querySelectorAll<HTMLElement>('.map-problem-marker,.canvas-controls')].flatMap(item => {
        const box = item.getBoundingClientRect();
        const local = screenBoxToSvg({ x: box.left, y: box.top, width: box.width, height: box.height }, matrix);
        return local && local.width > 0 && local.height > 0 ? [local] : [];
      });
      const labels = placeBufferAnnotations(requests, obstacles, viewportBox)
        .map(label => ({ ...label, ...textMetrics.get(label.edgeId)! }));
      const next = { key: bufferSlice.key, labels };
      setBufferLayout(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
      onBufferAnnotationCount?.(bufferSlice.key, labels.length);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    element.querySelectorAll('[data-buffer-measure]').forEach(text => observer?.observe(text));
    window.addEventListener('resize', measure);
    return () => { active = false; observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, [bufferSlice, geometryKey, onBufferAnnotationCount]);
  const fit = () => {
    const rect = svg.current?.getBoundingClientRect();
    let scale = 1;
    for (let pass = 0; pass < 12; pass++) {
      const layout = buildLayout(scale);
      const bounds = vsm ? [...layout.obstacles, ...layout.edges.flatMap(item => [item.callout, ...(item.pile ? [item.pile] : [])])] : layout.obstacles;
      const minX = Math.min(...bounds.map(item => item.x), 0), minY = Math.min(...bounds.map(item => item.y), 0);
      const maxX = Math.max(...bounds.map(item => item.x + item.width), 600), maxY = Math.max(...bounds.map(item => item.y + item.height), 300);
      const next = Math.max(.2, Math.min(1, (rect?.width ?? 800) / (maxX - minX + 80), Math.max(120, (rect?.height ?? 600) - 64) / (maxY - minY + 80)));
      if (Math.abs(next - scale) < .001) break;
      scale = Math.min(scale, next);
    }
    const layout = buildLayout(scale);
    const bounds = vsm ? [...layout.obstacles, ...layout.edges.flatMap(item => [item.callout, ...(item.pile ? [item.pile] : [])])] : layout.obstacles;
    const minX = Math.min(...bounds.map(item => item.x), 0), minY = Math.min(...bounds.map(item => item.y), 0);
    let y = 30 - minY * scale;
    const controls = svg.current?.parentElement?.querySelector<HTMLElement>('.canvas-controls');
    const svgRect = svg.current?.getBoundingClientRect(), controlsRect = controls?.getBoundingClientRect();
    if (controls && svgRect && controlsRect && getComputedStyle(controls).position === 'static') {
      const controlsTop = controlsRect.top - svgRect.top;
      const contentBottom = Math.max(...bounds.map(item => item.y + item.height), 300) * scale + y;
      y -= Math.max(0, contentBottom + 8 - controlsTop);
    }
    onViewport({ x: 30 - minX * scale, y, scale });
  };
  useLayoutEffect(() => {
    if (!vsm || didAutoFitVsm.current) return;
    didAutoFitVsm.current = true;
    if (viewport.x === 20 && viewport.y === 20 && viewport.scale === 1) fit();
  }, [fit, vsm, viewport.x, viewport.y, viewport.scale]);
  const vsmDiagnostics = vsmLayout ? [
    ...vsmLayout.invalidEdgeIds.map(id => ({ id, kind: 'Связь с отсутствующим объектом' })),
    ...vsmLayout.cyclicEdgeIds.map(id => ({ id, kind: 'Связь в циклическом компоненте' })),
    ...vsmLayout.cyclicEntityIds.map(id => ({ id, kind: 'Операция внутри цикла' })),
    ...vsmLayout.cycleDependentEntityIds.map(id => ({ id, kind: 'Операция зависит от циклического участка' })),
    ...vsmLayout.disconnectedEntityIds.map(id => ({ id, kind: 'Отдельный компонент потока' })),
  ] : [];
  return <section className={`canvas-area${vsm ? ' kpsc-canvas' : ''}`} aria-label={vsm ? 'Карта потока создания ценности' : 'Холст процесса'}>
    <div className="canvas-drawing">
      {vsmDiagnostics.length > 0 && <div role="status" aria-label="КПСЦ показан частично"
        style={{ position: 'absolute', insetBlockStart: 8, insetInlineStart: 8, zIndex: 3, maxWidth: 'min(420px, calc(100% - 16px))' }}>
        <p>КПСЦ показан частично — проверьте связи.</p>
        <details>
          <summary>Найти источник · {vsmDiagnostics.length}</summary>
          {vsmDiagnostics.map(({ id, kind }) => {
            const object = objects.find(item => item.id === id);
            const title = object?.title ?? mapObjectTitle(sheet, id) ?? id;
            return <button key={`${kind}:${id}`} type="button" onClick={() => onSelect(id)}>
              {kind}: {title} · {id}
            </button>;
          })}
        </details>
      </div>}
      <svg ref={svg} className={`process-canvas tool-${toolMode}`} tabIndex={0} aria-label={vsm ? 'Карта КПСЦ' : 'Схема'} onKeyDown={event => {
        if (event.key === 'Escape' && toolMode !== 'select') { event.preventDefault(); setToolMode('select'); setDrag(null); setPan(null); setPreview(null); }
        if (event.key === 'Enter' && (toolMode === 'place' || toolMode === 'zoom')) {
          event.preventDefault();
          const rect = svg.current!.getBoundingClientRect();
          const center = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 };
          if (toolMode === 'place') placeAt(center.clientX, center.clientY);
          else zoomAt(center.clientX, center.clientY);
        }
      }} onPointerDown={event => {
        if (event.target !== event.currentTarget) return;
        if (toolMode === 'place') { placeAt(event.clientX, event.clientY); return; }
        if (toolMode === 'zoom') { zoomAt(event.clientX, event.clientY); return; }
        if (toolMode === 'pan' || toolMode === 'select') startPan(event);
      }} onPointerMove={event => {
        if (pan) onViewport({ ...viewport, x: pan.vx + event.clientX - pan.x, y: pan.vy + event.clientY - pan.y });
        if (drag) { const p = point(event); setPreview({ id: drag.id, x: Math.round((p.x - drag.dx) / 20) * 20, y: Math.round((p.y - drag.dy) / 20) * 20 }); }
      }} onPointerUp={() => {
        if (drag && preview && !vsm) onMove(drag.id, preview.x, preview.y);
        setDrag(null); setPreview(null); setPan(null);
      }} onPointerCancel={() => { setDrag(null); setPreview(null); setPan(null); }}>
        <defs>
          <pattern id={gridId} width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="var(--diagram-grid)" strokeWidth=".5" /></pattern>
          <marker id={arrowId} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--diagram-line)" /></marker>
        </defs>
        <g transform={`translate(${viewport.x},${viewport.y}) scale(${viewport.scale})`}>
          {grid ? <rect x="-10000" y="-10000" width="20000" height="20000" fill={`url(#${gridId})`} pointerEvents="none" /> : null}
          {edges.map(({ edge, ax, ay, bx, by, mx }) => <g key={edge.id} data-edge-id={edge.id} className={selectedIds.includes(edge.id) ? 'diagram-edge selected' : 'diagram-edge'} onClick={event => onSelect(edge.id, event.shiftKey)}>
            <path className="kpsc-edge-hit" d={`M${ax} ${ay}H${mx}V${by}H${bx}`} />
            <path className="material-flow" d={`M${ax} ${ay}H${mx}V${by}H${bx}`} fill="none" markerEnd={`url(#${arrowId})`} />
          </g>)}
          {objects.map(item => {
            const pos = position(item.id)!, metric = metrics.get(item.id), group = sheet.groups.find(value => value.id === item.id);
            const width = widthOf(item.id), height = heightOf(item.id), errors = analysis.errors.some(error => error.entityIds.includes(item.id));
            const title = item.kind === 'step' ? `${item.stepNo ?? '—'}. ${item.title}` : item.title;
            const rawTime = 'timeValue' in item && item.timeValue !== null && item.timeUnit !== null ? `${formatKpscNumber(item.timeValue)} ${item.timeUnit}` : '—';
            const time = metric?.elapsedCycleSec !== null && metric?.elapsedCycleSec !== undefined ? `${formatKpscNumber(metric.elapsedCycleSec)} сек` : rawTime;
            return <g key={item.id} onDoubleClick={()=>{if(item.kind==='container')onOpenLevel?.({kind:'container',containerId:item.id});else if(item.kind==='group')onOpenLevel?.({kind:'group',groupId:item.id});}} data-entity-id={item.id} className={`diagram-node ${selectedIds.includes(item.id) ? 'selected' : ''} ${metric?.isOverTakt ? 'overloaded' : ''} ${errors ? 'invalid' : ''}`} transform={`translate(${pos.x},${pos.y})`} onPointerDown={event => {
              event.stopPropagation();
              if (toolMode === 'place') { placeAt(event.clientX, event.clientY); return; }
              if (toolMode === 'zoom') { zoomAt(event.clientX, event.clientY); return; }
              if (toolMode === 'pan') { startPan(event as unknown as PointerEvent<SVGSVGElement>); return; }
              if (vsm) { onSelect(item.id, event.shiftKey); return; }
              if ((toolMode === 'connect' || connect) && !readOnly) {
                const isEndpoint = (id: string | null) => !!id && objects.some(object => object.id === id)
                  && (sheet.groups.some(group => group.id === id)
                  || sheet.nodes.some(node => node.id === id && node.kind !== 'step' && node.kind !== 'ref'));
                if (item.kind === 'container' || item.kind === 'step' || item.kind === 'ref') return;
                if (isEndpoint(selected) && selected !== item.id) onConnect(selected!, item.id);
                else onSelect(item.id);
                return;
              }
              if (event.shiftKey || !selectedIds.includes(item.id)) onSelect(item.id, event.shiftKey);
              if (toolMode === 'select' && !readOnly && item.kind!=='container') { const p = point(event); setDrag({ id: item.id, dx: p.x - item.x, dy: p.y - item.y }); event.currentTarget.setPointerCapture?.(event.pointerId); }
            }}>
              <title>{title}</title>
              {vsm && item.kind === 'warehouse' ? <WarehouseGlyph title={item.title} stockQty={item.stockQty} /> : <>
                <rect width={width} height={height} rx="4" />
                {vsm ? <path className="kpsc-divider" d={`M0 32H${width}`} /> : null}
                <text x="12" y="24" className="node-title">{title.length > 27 ? title.slice(0, 26) + '…' : title}</text>
                <text x="12" y={vsm ? 50 : 46}>{item.kind === 'warehouse' ? 'Доступно: ' + (item.stockQty ?? 'не задано') : item.kind === 'output' ? 'Готовая продукция' : item.kind === 'ref' ? 'Переход к листу' : item.kind==='container'?`Процесс · ${item.memberCount} объектов`:`${time} · ${item.staff} чел.`}</text>
                {metric ? <text x="12" y={vsm ? 69 : 66}>{metric.loadPct === null ? 'Такт не подтверждён' : `Загрузка ${formatKpscNumber(Math.round(metric.loadPct * 10) / 10)}%`}</text> : null}
              </>}
              {errors ? <text x={width - 22} y="24" className="error-text">!</text> : null}
              {!vsm && group && viewLevel === 'steps' ? sheet.nodes.filter(node => node.stationGroupId === group.id).map((node, index) => <text key={node.id} x="12" y={90 + index * 24}>{node.stepNo}. {node.title} · {node.timeValue ?? '—'} {node.timeUnit ?? ''}</text>) : null}
            </g>;
          })}
          {hierarchyView?.projection.stepDependencies.map(dep=>{const from=position(dep.fromStepId),to=position(dep.toStepId);return from&&to?<g key={dep.id} data-dependency-id={dep.id}><path className="hierarchy-dependency" d={`M${from.x+widthOf(from.id)} ${from.y+40}L${to.x} ${to.y+40}`} markerEnd={`url(#${arrowId})`}/><title>Порядок действий · {dep.source}</title></g>:null;})}
          {hierarchyPorts?.map(port=><g key={port.id} data-port-edge-id={port.edgeId} role="img" aria-label={port.label}><title>{port.label}</title><circle className="hierarchy-port" cx={port.x} cy={port.y} r="6"/><text className="hierarchy-port-label" x={port.x+10} y={port.y-10}>{port.direction==='in'?'Вход':'Выход'} · {port.edgeId}</text></g>)}
          {sheet.stickies.map(note => <g key={note.id} className="diagram-sticky" transform={`translate(${note.x},${note.y})`} onClick={event => onSelect(note.id, event.shiftKey)}><rect width="180" height="90" rx="4" /><text x="12" y="24">{note.text.slice(0, 25)}</text></g>)}
          {edges.map(({ edge, ax, ay, bx, by, mx, label, details, callout, quantity, pile }) => <g key={edge.id} className={selectedIds.includes(edge.id) ? 'diagram-edge selected' : 'diagram-edge'}>
            <path className="kpsc-edge-leader" d={`M${mx} ${callout.y + callout.height}V${Math.min(ay, by)}`} />
            <g className="kpsc-annotation" role="button" tabIndex={0} aria-pressed={selectedIds.includes(edge.id)}
              aria-label={`Материальный поток: ${edge.method}. ${details}`} data-edge-id={edge.id}
              onPointerDown={event => event.stopPropagation()} onClick={event => onSelect(edge.id, event.shiftKey)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(edge.id); } }}>
              <title>{mapObjectTitle(sheet, edge.id)}. {details}</title>
              <rect className="kpsc-annotation-hit" x={callout.x} y={callout.y} width={callout.width} height={callout.height} />
              {vsm ? <><text x={callout.x + 12} y={callout.y + callout.height / 2 - 6}>{edge.method}</text><text x={callout.x + 12} y={callout.y + callout.height / 2 + 12}>{details}</text></> : <text x={mx} y={callout.y + 17} textAnchor="middle" style={{ fontSize: 12 }}>{label}</text>}
            </g>
            {pile && quantity !== undefined ? <><path className="kpsc-edge-leader" d={`M${mx} ${Math.max(ay, by)}V${pile.y}`} /><WipPileGlyph edgeId={edge.id} quantity={quantity} x={pile.x + 4} y={pile.y + pile.height / 2 - 15} scale={viewport.scale} onSelect={onSelect} /></> : null}
          </g>)}
        </g>
        {bufferSlice && <g className="buffer-annotation-layer" pointerEvents="none">
          <g className="buffer-annotation-measure" aria-hidden="true">{bufferSlice.rows.map(row => <text key={row.edgeId} data-buffer-measure={row.edgeId}>
            <tspan x="0" dy="0">Перед: {row.receivedQty}</tspan><tspan x="0" dy="1.5em">Готово: {row.readyQty}</tspan><tspan x="0" dy="1.5em">В пути: {row.inTransitQty}</tspan>
          </text>)}</g>
          {bufferLayout.key === bufferSlice.key && bufferLayout.labels.map(label => {
            const row = bufferSlice.rows.find(row => row.edgeId === label.edgeId)!;
            const [start, end] = label.leader;
            return <g key={row.edgeId} className="buffer-annotation" data-buffer-edge-id={row.edgeId} role="img"
              aria-label={`Очереди на переходе ${row.label}, время ${bufferTimeText(bufferSlice.timeSec)} с. Перед операцией ${row.receivedQty}, готово к отправке ${row.readyQty}, в пути ${row.inTransitQty}. Модельный прогноз`}>
              <path d={`M${start.x} ${start.y}L${end.x} ${end.y}`} />
              <rect x={label.x} y={label.y} width={label.width} height={label.height} rx="3" />
              <text transform={`translate(${label.x + label.padding - label.textBox.x},${label.y + label.padding - label.textBox.y})`}>
                <tspan x="0" dy="0">Перед: {row.receivedQty}</tspan><tspan x="0" dy="1.5em">Готово: {row.readyQty}</tspan><tspan x="0" dy="1.5em">В пути: {row.inTransitQty}</tspan>
              </text>
            </g>;
          })}
        </g>}
      </svg>
      {problems.map(({ id, items, x, y }) => {
        const title = mapObjectTitle(sheet, id), count = items.length;
        return <button key={id} type="button" className="map-problem-marker" style={{ left: viewport.x + x * viewport.scale, top: viewport.y + y * viewport.scale }} aria-label={count === 1 ? `Проблема №${items[0]!.number}, ${title}` : `${count} проблемы, ${title}`} onClick={() => { onSelect(id); onProblemSelect?.(id); }}>
          <svg viewBox="0 0 28 28" aria-hidden="true"><polygon points="14,0 17,7 25,5 23,13 28,18 20,21 20,28 14,24 8,28 8,21 0,18 5,13 3,5 11,7" /><text x="14" y="18" textAnchor="middle">{count === 1 ? items[0]!.number : `×${count}`}</text></svg>
        </button>;
      })}
      <div className="canvas-controls"><button onClick={() => onViewport({ ...viewport, scale: Math.max(.2, viewport.scale - .1) })} aria-label="Уменьшить масштаб">−</button><button onClick={() => onViewport({ x: 0, y: 0, scale: 1 })}>{Math.round(viewport.scale * 100)}%</button><button onClick={() => onViewport({ ...viewport, scale: Math.min(3, viewport.scale + .1) })} aria-label="Увеличить масштаб">+</button><button onClick={fit}>Вписать</button></div>
    </div>
    {vsm ? <div className="kpsc-services"><KpscLegend /><div className="vsm-time"><strong>Временная лестница</strong><span>Обработка: {analysis.simulation?.vaTimeSec ?? '—'} компонент·с</span><span>Ожидание и транспорт: {analysis.simulation?.nvaTimeSec ?? '—'} компонент·с</span><small>Агрегатные компонент-секунды не являются разложением индивидуального ВПП.</small></div></div> : null}
  </section>;
}
