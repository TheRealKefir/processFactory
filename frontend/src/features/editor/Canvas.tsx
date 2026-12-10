import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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
import { buildRoundedOrthogonalPath, routeOrthogonalEdges } from './edgeRouting';
import './map-problems.css';
import './kpsc-symbols.css';

export type EdgeDesignMode = 'animated' | 'colored' | 'classic';

const TRANSPORT_THEMES = {
  manual: { color: '#2563eb', label: 'Вручную' },
  cart: { color: '#0d9488', label: 'Тележка' },
  vehicle: { color: '#d97706', label: 'Машина' },
  truck: { color: '#15803d', label: 'Грузовик' },
  flow: { color: '#64748b', label: 'Переход' },
} as const;
type TransportThemeKey = keyof typeof TRANSPORT_THEMES;
function transportKey(method: string): TransportThemeKey {
  if (method === 'Вручную') return 'manual';
  if (method === 'Тележка') return 'cart';
  if (method === 'Машина') return 'vehicle';
  if (method === 'Грузовик') return 'truck';
  return 'flow';
}
function TransportVehicleGlyph({ kind, color }: { kind: TransportThemeKey; color: string }) {
  if (kind === 'truck') {
    return <g className="edge-vehicle-icon" pointerEvents="none">
      <rect x="-10" y="-7" width="12" height="8" rx="1.2" fill={color} stroke="#fff" strokeWidth="1" />
      <path d="M2 -5H7L10 -1V1H2Z" fill={color} stroke="#fff" strokeWidth="1" />
      <circle cx="-6" cy="2.5" r="2" fill="#1e293b" stroke="#fff" strokeWidth="0.8" />
      <circle cx="6" cy="2.5" r="2" fill="#1e293b" stroke="#fff" strokeWidth="0.8" />
    </g>;
  }
  if (kind === 'vehicle') {
    return <g className="edge-vehicle-icon" pointerEvents="none">
      <path d="M-8 1V-2L-5 -6H4L8 -2V1Z" fill={color} stroke="#fff" strokeWidth="1" />
      <circle cx="-4.5" cy="2.5" r="2" fill="#1e293b" stroke="#fff" strokeWidth="0.8" />
      <circle cx="4.5" cy="2.5" r="2" fill="#1e293b" stroke="#fff" strokeWidth="0.8" />
    </g>;
  }
  if (kind === 'cart') {
    return <g className="edge-vehicle-icon" pointerEvents="none">
      <path d="M-8 -5H-5L-3 1H6L8 -3H-4" fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="-2" y="-5" width="7" height="4" rx="1" fill={color} stroke="#fff" strokeWidth="0.8" />
      <circle cx="-2.5" cy="3.2" r="1.8" fill="#1e293b" stroke="#fff" strokeWidth="0.7" />
      <circle cx="5" cy="3.2" r="1.8" fill="#1e293b" stroke="#fff" strokeWidth="0.7" />
    </g>;
  }
  if (kind === 'manual') {
    return <g className="edge-vehicle-icon" pointerEvents="none">
      <rect x="-5.5" y="-5.5" width="11" height="11" rx="2" fill={color} stroke="#fff" strokeWidth="1.2" />
      <path d="M-5.5 0H5.5M0 -5.5V-1.5" stroke="#fff" strokeWidth="1" />
    </g>;
  }
  return <circle r="3.5" fill={color} stroke="#fff" strokeWidth="1" pointerEvents="none" />;
}

interface Props {
  edgeDesign?: EdgeDesignMode;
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
  onSelect: (id: string | null, additive?: boolean) => void;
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
  toolMode = connect ? 'connect' : 'select', onToolModeChange, onPlace, edgeDesign = 'animated',
}: Props) {
  const viewLevel = viewLevelOverride ?? sheet.viewLevel;
  const svg = useRef<SVGSVGElement>(null);
  const defsId = useId();
  const gridId = `${defsId}-grid`, arrowId = `${defsId}-arrow`;
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; startX: number; startY: number; moved: boolean; additive: boolean } | null>(null);
  const [pan, setPan] = useState<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const [preview, setPreview] = useState<{ id: string; x: number; y: number } | null>(null);
  const [connectDrag, setConnectDrag] = useState<{ fromId: string; startX: number; startY: number; x: number; y: number } | null>(null);
  const viewportRef = useRef(viewport); viewportRef.current = viewport;
  const onViewportRef = useRef(onViewport); onViewportRef.current = onViewport;
  useEffect(() => {
    const element = svg.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = viewportRef.current;
      const rect = element.getBoundingClientRect();
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      const scale = Math.max(0.2, Math.min(3, Math.round(current.scale * factor * 100) / 100));
      if (scale === current.scale) return;
      const screenX = event.clientX - rect.left, screenY = event.clientY - rect.top;
      const worldX = (screenX - current.x) / current.scale, worldY = (screenY - current.y) / current.scale;
      onViewportRef.current({ x: screenX - worldX * scale, y: screenY - worldY * scale, scale });
    };
    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => element.removeEventListener('wheel', handleWheel);
  }, []);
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
    setPan({ x: event.clientX, y: event.clientY, vx: viewport.x, vy: viewport.y, moved: false });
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
      if (object) return [{ id, items, x: object.x + widthOf(id) + 14, y: object.y + 14 }];
      const a = edge && position(edge.from), b = edge && position(edge.to);
      if (!edge || !a || !b) return [];
      return [{ id, items, x: (a.x + widthOf(edge.from) + b.x) / 2, y: vsm ? Math.min(a.y, b.y) - 18 : (a.y + b.y) / 2 + 24 }];
    });
    const nodeBoxes = new Map(objects.map(item => {
      const pos = position(item.id)!;
      return [item.id, { id: item.id, x: pos.x, y: pos.y, width: widthOf(item.id), height: heightOf(item.id) }];
    }));
    const obstacles: AnnotationBox[] = [
      ...[...nodeBoxes.values()].map(({ x, y, width, height }) => ({ x, y, width, height })),
      ...(hierarchyPorts?.map(port=>({x:port.x-8,y:port.y-12,width:200,height:28}))??[]),
      ...(sheet.stickies.map(note => { const pos = preview?.id === note.id ? preview : note; return { x: pos.x, y: pos.y, width: 224, height: 118 }; })),
      ...problems.map(problem => ({ x: problem.x - 22 / scale, y: problem.y - 22 / scale, width: 44 / scale, height: 44 / scale })),
    ];
    const rawRoutes = !vsm && hierarchyView
      ? hierarchyView.links.map(link => {
        const mLink = materialLinks.get(link.edge.id);
        const fromEntityId = mLink?.from.kind === 'entity' ? mLink.from.entityId : undefined;
        const toEntityId = mLink?.to.kind === 'entity' ? mLink.to.entityId : undefined;
        const fromPos = fromEntityId ? position(fromEntityId) : undefined;
        const toPos = toEntityId ? position(toEntityId) : undefined;
        return {
          edge: link.edge,
          fromKey: fromEntityId ?? `port-out-${link.edge.id}`,
          toKey: toEntityId ?? `port-in-${link.edge.id}`,
          ax: fromPos ? fromPos.x + widthOf(fromEntityId!) : link.ax,
          ay: fromPos ? fromPos.y + 40 : link.ay,
          bx: toPos ? toPos.x : link.bx,
          by: toPos ? toPos.y + 40 : link.by,
          fromBox: fromEntityId ? nodeBoxes.get(fromEntityId) : undefined,
          toBox: toEntityId ? nodeBoxes.get(toEntityId) : undefined,
          lane: 0,
        };
      })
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
          const actualFromKey = vsm ? fromKey : layoutEdge.from;
          const actualToKey = vsm ? toKey : layoutEdge.to;
          const fBox = !fromPort ? (vsm ? { id: actualFromKey, x: from.x, y: from.y, width: widthOf(actualFromKey), height: heightOf(actualFromKey) } : nodeBoxes.get(actualFromKey)) : undefined;
          const tBox = !toPort ? (vsm ? { id: actualToKey, x: to.x, y: to.y, width: widthOf(actualToKey), height: heightOf(actualToKey) } : nodeBoxes.get(actualToKey)) : undefined;
          return [{
            edge,
            fromKey: actualFromKey,
            toKey: actualToKey,
            ax: from.x + (fromPort ? 0 : widthOf(fromKey)),
            ay: from.y + (fromPort ? 0 : 40),
            bx: to.x,
            by: to.y + (toPort ? 0 : 40),
            fromBox: fBox,
            toBox: tBox,
            lane,
          }];
        });
    const routedEdges = routeOrthogonalEdges(
      rawRoutes.map(r => ({
        id: r.edge.id,
        fromId: r.fromKey,
        toId: r.toKey,
        ax: r.ax,
        ay: r.ay,
        bx: r.bx,
        by: r.by,
        fromBox: r.fromBox,
        toBox: r.toBox,
        preferredLane: r.lane,
      })),
      [...nodeBoxes.values()],
      14,
    );
    const routedById = new Map(routedEdges.map(r => [r.id, r]));
    const anchors = rawRoutes.map(({ edge }) => {
      const routed = routedById.get(edge.id)!;
      const { ax, ay, bx, by, mx, labelY, pathD } = routed;
      const time = edge.timeValue === null || edge.timeUnit === null ? '—' : `${formatKpscNumber(edge.timeValue)} ${edge.timeUnit}`;
      const label = `${edge.method} · ${edge.batchSize} шт · ${time}`;
      const details = `Партия: ${formatKpscNumber(edge.batchSize)} шт · Время: ${time}`;
      const labelWidth = vsm ? Math.max(Math.max(edge.method.length, details.length) * 7.3 + 24, 44 / scale) : label.length * 7 + 20;
      return { edge, ax, ay, bx, by, mx, labelY, pathD, label, details, labelWidth };
    });
    const lanes = getEdgeAnnotationLanes(anchors.map(item => item.edge), anchors.map(item => ({ left: item.mx - item.labelWidth / 2, right: item.mx + item.labelWidth / 2 })));
    const calloutObstacles = [...obstacles];
    const edges = anchors.map((anchor, index) => {
      const { edge, ax, ay, bx, by, mx, labelY, pathD, label, details, labelWidth } = anchor;
      const annotationHeight = Math.max(44, 44 / scale);
      const callout = vsm
        ? placeAnnotation({ x: mx - labelWidth / 2, y: Math.min(ay, by) - 48 - annotationHeight - lanes[index]! * Math.max(48, annotationHeight + 8), width: labelWidth, height: annotationHeight }, calloutObstacles, 'above')
        : placeAnnotation({ x: mx - labelWidth / 2, y: labelY - 40 - lanes[index]! * 30, width: labelWidth, height: 24 }, calloutObstacles, 'above');
      calloutObstacles.push(callout);
      const quantity = vsm ? getInitialWip(sheet.shiftConfig.initialWipByEdge, edge.id) : undefined;
      const pileWidth = quantity === undefined ? 0 : Math.max(60 + `НЗП на старте: ${formatKpscNumber(quantity)} шт`.length * 7.3, 44 / scale);
      const pile = quantity === undefined ? undefined : placeAnnotation({ x: mx - pileWidth / 2, y: Math.max(ay, by) + 8, width: pileWidth, height: annotationHeight }, calloutObstacles, 'below');
      if (pile) calloutObstacles.push(pile);
      return { edge, ax, ay, bx, by, mx, labelY, pathD, label, details, callout, quantity, pile };
    });
    const stepDependencies = routeOrthogonalEdges(
      (hierarchyView?.projection.stepDependencies ?? []).flatMap(dep => {
        const from = position(dep.fromStepId), to = position(dep.toStepId);
        if (!from || !to) return [];
        return [{
          id: dep.id,
          fromId: dep.fromStepId,
          toId: dep.toStepId,
          ax: from.x + widthOf(from.id),
          ay: from.y + heightOf(from.id) / 2,
          bx: to.x,
          by: to.y + heightOf(to.id) / 2,
          fromBox: nodeBoxes.get(dep.fromStepId),
          toBox: nodeBoxes.get(dep.toStepId),
        }];
      }),
      [...nodeBoxes.values()],
      14,
    ).map(routed => ({
      ...routed,
      source: hierarchyView?.projection.stepDependencies.find(d => d.id === routed.id)?.source ?? '',
    }));
    return { problems, obstacles, edges, stepDependencies };
  };
  const { problems, edges, stepDependencies } = buildLayout(viewport.scale);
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
    const vw = rect?.width || 800;
    const vh = rect?.height || 600;
    const bottomReserve = 64;
    const usableH = Math.max(120, vh - bottomReserve);
    const pad = 40;
    let scale = 1;
    for (let pass = 0; pass < 12; pass++) {
      const layout = buildLayout(scale);
      const bounds = vsm ? [...layout.obstacles, ...layout.edges.flatMap(item => [item.callout, ...(item.pile ? [item.pile] : [])])] : layout.obstacles;
      if (!bounds.length) { onViewport({ x: 0, y: 0, scale: 1 }); return; }
      const minX = Math.min(...bounds.map(item => item.x)), minY = Math.min(...bounds.map(item => item.y));
      const maxX = Math.max(...bounds.map(item => item.x + item.width)), maxY = Math.max(...bounds.map(item => item.y + item.height));
      const contentW = Math.max(1, maxX - minX), contentH = Math.max(1, maxY - minY);
      const next = Math.max(.2, Math.min(1, (vw - pad * 2) / contentW, (usableH - pad * 2) / contentH));
      if (Math.abs(next - scale) < .001) break;
      scale = Math.min(scale, next);
    }
    const layout = buildLayout(scale);
    const bounds = vsm ? [...layout.obstacles, ...layout.edges.flatMap(item => [item.callout, ...(item.pile ? [item.pile] : [])])] : layout.obstacles;
    if (!bounds.length) { onViewport({ x: 0, y: 0, scale: 1 }); return; }
    const minX = Math.min(...bounds.map(item => item.x)), minY = Math.min(...bounds.map(item => item.y));
    const maxX = Math.max(...bounds.map(item => item.x + item.width)), maxY = Math.max(...bounds.map(item => item.y + item.height));
    const contentW = (maxX - minX) * scale, contentH = (maxY - minY) * scale;
    const x = Math.round((vw - contentW) / 2 - minX * scale);
    let y = Math.round((usableH - contentH) / 2 - minY * scale);
    const controls = svg.current?.parentElement?.querySelector<HTMLElement>('.canvas-controls');
    const svgRect = svg.current?.getBoundingClientRect(), controlsRect = controls?.getBoundingClientRect();
    if (controls && svgRect && controlsRect && getComputedStyle(controls).position === 'static') {
      const controlsTop = controlsRect.top - svgRect.top;
      const contentBottom = maxY * scale + y;
      y -= Math.max(0, contentBottom + 8 - controlsTop);
    }
    onViewport({ x, y, scale });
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
            return <button key={`${kind}:${id}`} type="button" data-diagnostic-id={id} onClick={() => onSelect(id)}>
              {kind}: {title}
            </button>;
          })}
        </details>
      </div>}
      <svg ref={svg} className={`process-canvas tool-${toolMode}`} tabIndex={0} aria-label={vsm ? 'Карта КПСЦ' : 'Схема'} onContextMenu={event => {
        if (event.ctrlKey && !vsm && !readOnly) event.preventDefault();
      }} onKeyDown={event => {
        if (event.key === 'Escape' && (toolMode !== 'select' || connectDrag)) { event.preventDefault(); setToolMode('select'); setDrag(null); setPan(null); setPreview(null); setConnectDrag(null); }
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
        if (pan) {
          const dx = event.clientX - pan.x, dy = event.clientY - pan.y;
          const moved = pan.moved || Math.hypot(dx, dy) > 4;
          if (moved !== pan.moved) setPan(current => current ? { ...current, moved } : null);
          if (moved) onViewport({ ...viewport, x: pan.vx + dx, y: pan.vy + dy });
        }
        if (drag) {
          const moved = drag.moved || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4;
          if (moved !== drag.moved) setDrag(current => current ? { ...current, moved } : null);
          if (moved) {
            const p = point(event);
            setPreview({ id: drag.id, x: Math.round((p.x - drag.dx) / 20) * 20, y: Math.round((p.y - drag.dy) / 20) * 20 });
          }
        }
        if (connectDrag) { const p = point(event); setConnectDrag(current => current ? { ...current, x: p.x, y: p.y } : null); }
      }} onPointerUp={event => {
        if (connectDrag) {
          const dist = Math.hypot(connectDrag.x - connectDrag.startX, connectDrag.y - connectDrag.startY);
          const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-entity-id]') : null;
          const targetId = hit?.getAttribute('data-entity-id') ?? null;
          const validTarget = !!targetId && targetId !== connectDrag.fromId && objects.some(o => o.id === targetId)
            && (sheet.groups.some(g => g.id === targetId) || sheet.nodes.some(n => n.id === targetId && n.kind !== 'step' && n.kind !== 'ref'));
          if (validTarget && targetId) onConnect(connectDrag.fromId, targetId);
          else if (dist < 6) { onSelect(connectDrag.fromId); setToolMode('connect'); }
          setConnectDrag(null);
          return;
        }
        if (pan && !pan.moved && toolMode === 'select' && selected !== null) onSelect(null);
        if (drag) {
          if (drag.moved) {
            if (preview && !vsm) onMove(drag.id, preview.x, preview.y);
          } else {
            onSelect(drag.id, drag.additive);
          }
        }
        setDrag(null); setPreview(null); setPan(null);
      }} onPointerCancel={() => { setDrag(null); setPreview(null); setPan(null); setConnectDrag(null); }}>
        <defs>
          <pattern id={gridId} width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" fill="none" stroke="var(--diagram-grid)" strokeWidth=".5" /></pattern>
          <marker id={arrowId} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--diagram-line)" /></marker>
          {(Object.entries(TRANSPORT_THEMES) as [TransportThemeKey, { color: string }][]).map(([key, theme]) => (
            <marker key={key} id={`${arrowId}-${key}`} viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill={theme.color} /></marker>
          ))}
        </defs>
        <g transform={`translate(${viewport.x},${viewport.y}) scale(${viewport.scale})`}>
          {grid ? <rect x="-10000" y="-10000" width="20000" height="20000" fill={`url(#${gridId})`} pointerEvents="none" /> : null}
          {edges.map(({ edge, ax, ay, bx, by, pathD }) => {
            const styled = !vsm && edgeDesign !== 'classic';
            const tKey = transportKey(edge.method);
            const tColor = TRANSPORT_THEMES[tKey].color;
            const dist = Math.hypot(bx - ax, by - ay);
            const dur = Math.max(1.8, Math.min(6, Math.round((dist / 130) * 10) / 10));
            return <g key={edge.id} data-edge-id={edge.id} data-transport={tKey} className={selectedIds.includes(edge.id) ? 'diagram-edge selected' : 'diagram-edge'} onClick={event => onSelect(edge.id, event.shiftKey)}>
              <path className="kpsc-edge-hit" d={pathD} />
              <path className="material-flow" d={pathD} fill="none" stroke={styled ? tColor : undefined} markerEnd={`url(#${styled ? `${arrowId}-${tKey}` : arrowId})`} />
              {!vsm && edgeDesign === 'animated' && <g className="edge-vehicle-motion" pointerEvents="none">
                <TransportVehicleGlyph kind={tKey} color={tColor} />
                <animateMotion dur={`${dur}s`} repeatCount="indefinite" path={pathD} />
              </g>}
            </g>;
          })}
          {objects.map(item => {
            const pos = position(item.id)!, metric = metrics.get(item.id), group = sheet.groups.find(value => value.id === item.id);
            const width = widthOf(item.id), height = heightOf(item.id), errors = analysis.errors.some(error => error.entityIds.includes(item.id));
            const title = item.kind === 'step' ? `${item.stepNo ?? '—'}. ${item.title}` : item.title;
            const rawTime = 'timeValue' in item && item.timeValue !== null && item.timeUnit !== null ? `${formatKpscNumber(item.timeValue)} ${item.timeUnit}` : '—';
            const time = metric?.elapsedCycleSec !== null && metric?.elapsedCycleSec !== undefined ? `${formatKpscNumber(metric.elapsedCycleSec)} сек` : rawTime;
            const canEmitEdge = !vsm && !readOnly && item.kind !== 'container' && item.kind !== 'step' && item.kind !== 'ref' && item.kind !== 'output';
            return <g key={item.id} onDoubleClick={()=>{if(item.kind==='container')onOpenLevel?.({kind:'container',containerId:item.id});else if(item.kind==='group')onOpenLevel?.({kind:'group',groupId:item.id});}} data-entity-id={item.id} className={`diagram-node ${selectedIds.includes(item.id) ? 'selected' : ''} ${metric?.isOverTakt ? 'overloaded' : ''} ${errors ? 'invalid' : ''}`} transform={`translate(${pos.x},${pos.y})`} onPointerUp={() => {
              if (!connectDrag || connectDrag.fromId === item.id) return;
              if (item.kind !== 'container' && item.kind !== 'step' && item.kind !== 'ref') {
                onConnect(connectDrag.fromId, item.id);
                setConnectDrag(null);
              }
            }} onPointerDown={event => {
              event.stopPropagation();
              if (toolMode === 'place') { placeAt(event.clientX, event.clientY); return; }
              if (toolMode === 'zoom') { zoomAt(event.clientX, event.clientY); return; }
              if (toolMode === 'pan') { startPan(event as unknown as PointerEvent<SVGSVGElement>); return; }
              if (vsm) { onSelect(item.id, event.shiftKey); return; }
              if ((toolMode === 'connect' || connect || event.ctrlKey) && !readOnly) {
                const isEndpoint = (id: string | null) => !!id && objects.some(object => object.id === id)
                  && (sheet.groups.some(group => group.id === id)
                  || sheet.nodes.some(node => node.id === id && node.kind !== 'step' && node.kind !== 'ref'));
                if (item.kind === 'container' || item.kind === 'step' || item.kind === 'ref') return;
                if (event.ctrlKey) event.preventDefault();
                if (isEndpoint(selected) && selected !== item.id) {
                  onConnect(selected!, item.id);
                  if (event.ctrlKey) onSelect(item.id);
                } else {
                  onSelect(item.id);
                  if (event.ctrlKey && canEmitEdge) {
                    const startX = pos.x + width, startY = pos.y + 40;
                    setConnectDrag({ fromId: item.id, startX, startY, x: startX, y: startY });
                    svg.current?.setPointerCapture?.(event.pointerId);
                  }
                }
                return;
              }
              if (toolMode === 'select' && !readOnly && item.kind !== 'container') {
                const p = point(event);
                setDrag({ id: item.id, dx: p.x - item.x, dy: p.y - item.y, startX: event.clientX, startY: event.clientY, moved: false, additive: event.shiftKey });
                event.currentTarget.setPointerCapture?.(event.pointerId);
              } else if (event.shiftKey || !selectedIds.includes(item.id)) {
                onSelect(item.id, event.shiftKey);
              }
            }}>
              <title>{title}</title>
              <clipPath id={`${defsId}-clip-${item.id}`}><rect x="0" y="0" width={Math.max(0, width - 8)} height={height} rx="6" /></clipPath>
              {vsm && item.kind === 'warehouse' ? <WarehouseGlyph title={item.title} stockQty={item.stockQty} /> : <>
                <rect width={width} height={height} rx="6" />
                {vsm ? <path className="kpsc-divider" d={`M0 32H${width}`} /> : null}
                <g clipPath={`url(#${defsId}-clip-${item.id})`}>
                  {(() => {
                    const maxTitle = Math.max(12, Math.floor((width - (errors ? 38 : 24)) / 8.8));
                    const shownTitle = title.length > maxTitle ? `${title.slice(0, maxTitle - 1).trimEnd()}…` : title;
                    const maxSub = Math.max(14, Math.floor((width - 24) / 7.4));
                    const rawSub = item.kind === 'warehouse' ? 'Доступно: ' + (item.stockQty ?? 'не задано') : item.kind === 'output' ? 'Готовая продукция' : item.kind === 'ref' ? 'Переход к листу' : item.kind==='container'?`Процесс · ${item.memberCount} объектов`:`${time} · ${item.staff} чел.`;
                    const shownSub = rawSub.length > maxSub ? `${rawSub.slice(0, maxSub - 1).trimEnd()}…` : rawSub;
                    return <>
                      <text x="12" y="24" className="node-title">{shownTitle}</text>
                      <text x="12" y={vsm ? 50 : 46}>{shownSub}</text>
                      {metric ? <text x="12" y={vsm ? 69 : 66}>{metric.loadPct === null ? 'Такт не подтверждён' : `Загрузка ${formatKpscNumber(Math.round(metric.loadPct * 10) / 10)}%`}</text> : null}
                      {!vsm && group && viewLevel === 'steps' ? sheet.nodes.filter(node => node.stationGroupId === group.id).map((node, index) => {
                        const line = `${node.stepNo}. ${node.title} · ${node.timeValue ?? '—'} ${node.timeUnit ?? ''}`;
                        const shownLine = line.length > maxSub ? `${line.slice(0, maxSub - 1).trimEnd()}…` : line;
                        return <text key={node.id} x="12" y={90 + index * 24}>{shownLine}</text>;
                      }) : null}
                    </>;
                  })()}
                </g>
              </>}
              {errors ? <text x={width - 22} y="24" className="error-text">!</text> : null}
              {canEmitEdge && <g className="node-connect-port" transform={`translate(${width},40)`} onPointerDown={event => {
                event.stopPropagation();
                const startX = pos.x + width, startY = pos.y + 40;
                setConnectDrag({ fromId: item.id, startX, startY, x: startX, y: startY });
                svg.current?.setPointerCapture?.(event.pointerId);
              }}>
                <title>Протяните или нажмите для создания связи</title>
                <circle r="7" />
                <path d="M-3 0H3M0.5-2.5L3 0L0.5 2.5" fill="none" />
              </g>}
            </g>;
          })}
          {connectDrag && (() => {
            const midX = (connectDrag.startX + connectDrag.x) / 2;
            const previewPts = connectDrag.x >= connectDrag.startX + 16
              ? [{ x: connectDrag.startX, y: connectDrag.startY }, { x: midX, y: connectDrag.startY }, { x: midX, y: connectDrag.y }, { x: connectDrag.x, y: connectDrag.y }]
              : [{ x: connectDrag.startX, y: connectDrag.startY }, { x: connectDrag.startX + 20, y: connectDrag.startY }, { x: connectDrag.startX + 20, y: (connectDrag.startY + connectDrag.y) / 2 }, { x: connectDrag.x - 20, y: (connectDrag.startY + connectDrag.y) / 2 }, { x: connectDrag.x - 20, y: connectDrag.y }, { x: connectDrag.x, y: connectDrag.y }];
            return <path className="connect-preview-line" d={buildRoundedOrthogonalPath(previewPts, 14)} fill="none" markerEnd={`url(#${arrowId})`} pointerEvents="none" />;
          })()}
          {stepDependencies.map(dep => <g key={dep.id} data-dependency-id={dep.id}><path className="hierarchy-dependency" d={dep.pathD} markerEnd={`url(#${arrowId})`} /><title>Порядок действий · {dep.source}</title></g>)}
          {hierarchyFocus?.kind !== 'group' && hierarchyPorts?.map(port=><g key={port.id} data-port-edge-id={port.edgeId} role="img" aria-label={port.direction==='in'?'Вход':'Выход'}><title>{port.direction==='in'?'Вход потока':'Выход потока'}</title><circle className="hierarchy-port" cx={port.x} cy={port.y} r="6"/><text className="hierarchy-port-label" x={port.x+10} y={port.y-10}>{port.direction==='in'?'Вход':'Выход'}</text></g>)}
          {sheet.stickies.map(note => {
            const pos = preview?.id === note.id ? preview : note;
            const headingRaw = note.title?.trim() || 'Заметка';
            const heading = headingRaw.length > 24 ? `${headingRaw.slice(0, 23)}…` : headingRaw;
            const wrapBody = (raw: string, maxChars: number, maxLines: number) => {
              const out: string[] = [];
              for (const paragraph of raw.split(/\r?\n/)) {
                if (!paragraph.trim()) { out.push(''); continue; }
                let line = '';
                for (const word of paragraph.split(/\s+/)) {
                  if (!line) {
                    line = word.length > maxChars ? word.slice(0, maxChars) : word;
                  } else if (line.length + 1 + word.length <= maxChars) {
                    line += ` ${word}`;
                  } else {
                    out.push(line);
                    line = word.length > maxChars ? word.slice(0, maxChars) : word;
                  }
                }
                if (line) out.push(line);
              }
              if (out.length > maxLines) {
                const trimmed = out.slice(0, maxLines);
                const last = trimmed[maxLines - 1] ?? '';
                trimmed[maxLines - 1] = `${last.slice(0, Math.max(0, maxChars - 1))}…`;
                return trimmed;
              }
              return out;
            };
            const bodyLines = note.text.trim() ? wrapBody(note.text, 27, 4) : [];
            const cardHeight = Math.max(108, 48 + Math.max(2, bodyLines.length) * 17 + 12);
            return <g key={note.id} className={`diagram-sticky${selectedIds.includes(note.id) ? ' selected' : ''}`} transform={`translate(${pos.x},${pos.y})`} onClick={event => { if (vsm || readOnly || toolMode !== 'select') onSelect(note.id, event.shiftKey); }} onPointerDown={event => {
              if (vsm || readOnly || toolMode !== 'select') return;
              event.stopPropagation();
              const p = point(event);
              setDrag({ id: note.id, dx: p.x - note.x, dy: p.y - note.y, startX: event.clientX, startY: event.clientY, moved: false, additive: event.shiftKey });
              event.currentTarget.setPointerCapture?.(event.pointerId);
            }}><rect width="224" height={cardHeight} rx="14" /><text className="sticky-title" x="14" y="26">{heading}</text><line className="sticky-divider" x1="14" y1="36" x2="210" y2="36" />{bodyLines.map((line, idx) => <text key={idx} className="sticky-body" x="14" y={54 + idx * 17}>{line}</text>)}</g>;
          })}
          {edges.map(({ edge, ay, by, mx, labelY, label, details, callout, quantity, pile }) => {
            const styled = !vsm && edgeDesign !== 'classic';
            const tKey = transportKey(edge.method);
            const tColor = TRANSPORT_THEMES[tKey].color;
            const time = edge.timeValue === null || edge.timeUnit === null ? '' : ` · ${formatKpscNumber(edge.timeValue)} ${edge.timeUnit}`;
            const compactLabel = `${edge.batchSize} шт${time}`;
            const pillW = Math.max(54, compactLabel.length * 6.8 + 20);
            const pillX = mx - pillW / 2;
            const pillY = (ay + by) / 2 - 11;
            return <g key={edge.id} className={selectedIds.includes(edge.id) ? 'diagram-edge selected' : 'diagram-edge'}>
              {!styled && <path className="kpsc-edge-leader" d={buildRoundedOrthogonalPath([{ x: callout.x + callout.width / 2, y: callout.y + callout.height }, { x: callout.x + callout.width / 2, y: (callout.y + callout.height + labelY) / 2 }, { x: mx, y: (callout.y + callout.height + labelY) / 2 }, { x: mx, y: labelY }], 6)} />}
              <g className={styled ? 'kpsc-annotation edge-inline-pill' : 'kpsc-annotation'} role="button" tabIndex={0} aria-pressed={selectedIds.includes(edge.id)}
                aria-label={`Материальный поток: ${edge.method}. ${details}`} data-edge-id={edge.id}
                onPointerDown={event => event.stopPropagation()} onClick={event => onSelect(edge.id, event.shiftKey)}
                onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(edge.id); } }}>
                <title>{mapObjectTitle(sheet, edge.id)}. {details}</title>
                {styled ? <>
                  <rect className="edge-pill-bg" x={pillX} y={pillY} width={pillW} height={22} rx="11" stroke={tColor} />
                  <circle cx={pillX + 10} cy={pillY + 11} r="3.5" fill={tColor} stroke="none" />
                  <text x={pillX + 18} y={pillY + 14.5} style={{ fontSize: 11 }}>{compactLabel}</text>
                </> : <>
                  <rect className="kpsc-annotation-hit" x={callout.x} y={callout.y} width={callout.width} height={callout.height} rx="4" />
                  {vsm ? <><text x={callout.x + 12} y={callout.y + callout.height / 2 - 6}>{edge.method}</text><text x={callout.x + 12} y={callout.y + callout.height / 2 + 12}>{details}</text></> : <text x={callout.x + callout.width / 2} y={callout.y + 16} textAnchor="middle" style={{ fontSize: 12 }}>{label}</text>}
                </>}
              </g>
              {pile && quantity !== undefined ? <><path className="kpsc-edge-leader" d={`M${mx} ${Math.max(ay, by)}V${pile.y}`} /><WipPileGlyph edgeId={edge.id} quantity={quantity} x={pile.x + 4} y={pile.y + pile.height / 2 - 15} scale={viewport.scale} onSelect={onSelect} /></> : null}
            </g>;
          })}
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
        const markerScale = Math.max(0.35, Math.min(2, viewport.scale));
        return <button key={id} type="button" className="map-problem-marker" style={{ left: viewport.x + x * viewport.scale, top: viewport.y + y * viewport.scale, transform: `translate(-50%, -50%) scale(${markerScale})` }} aria-label={count === 1 ? `Проблема №${items[0]!.number}, ${title}` : `${count} проблемы, ${title}`} onClick={() => { onSelect(id); onProblemSelect?.(id); }}>
          <svg viewBox="0 0 28 28" aria-hidden="true"><polygon points="14,0 17,7 25,5 23,13 28,18 20,21 20,28 14,24 8,28 8,21 0,18 5,13 3,5 11,7" /><text x="14" y="18" textAnchor="middle">{count === 1 ? items[0]!.number : `×${count}`}</text></svg>
        </button>;
      })}
      <div className="canvas-controls"><button onClick={() => onViewport({ ...viewport, scale: Math.max(.2, viewport.scale - .1) })} aria-label="Уменьшить масштаб">−</button><button onClick={() => onViewport({ x: 0, y: 0, scale: 1 })}>{Math.round(viewport.scale * 100)}%</button><button onClick={() => onViewport({ ...viewport, scale: Math.min(3, viewport.scale + .1) })} aria-label="Увеличить масштаб">+</button><button onClick={fit}>Вписать</button></div>
      {!vsm && edgeDesign !== 'classic' && hierarchyFocus?.kind !== 'group' && <div className="canvas-transport-legend" aria-label="Цвета способов переноса">
        {(['manual', 'cart', 'vehicle', 'truck'] as const).map(key => <span key={key}><i style={{ background: TRANSPORT_THEMES[key].color }} />{TRANSPORT_THEMES[key].label}</span>)}
      </div>}
    </div>
    {vsm ? <div className="kpsc-services"><KpscLegend /><div className="vsm-time"><strong>Временная лестница</strong><span>Обработка: {analysis.simulation?.vaTimeSec ?? '—'} компонент·с</span><span>Ожидание и транспорт: {analysis.simulation?.nvaTimeSec ?? '—'} компонент·с</span><small>Агрегатные компонент-секунды не являются разложением индивидуального ВПП.</small></div></div> : null}
  </section>;
}
