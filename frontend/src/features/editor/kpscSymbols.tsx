import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { ProcessEdge } from '../../types/domain';

export const formatKpscNumber = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 20 });

export function getInitialWip(values: Record<string, number> | undefined, edgeId: string): number | undefined {
  if (!values || !Object.hasOwn(values, edgeId)) return undefined;
  const value = values[edgeId];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Stable first-fit rows for horizontally overlapping callouts; never reorders source edges. */
export function getEdgeAnnotationLanes(edges: ProcessEdge[], ranges: Array<{ left: number; right: number }>): number[] {
  const rows: Array<Array<{ left: number; right: number }>> = [];
  return edges.map((_, index) => {
    const range = ranges[index]!;
    let row = rows.findIndex(items => items.every(item => range.right + 8 <= item.left || range.left >= item.right + 8));
    if (row < 0) { row = rows.length; rows.push([]); }
    rows[row]!.push(range);
    return row;
  });
}

export interface AnnotationBox { x: number; y: number; width: number; height: number }
export function boxesOverlap(a: AnnotationBox, b: AnnotationBox): boolean {
  return a.x < b.x + b.width + 8 && a.x + a.width + 8 > b.x
    && a.y < b.y + b.height + 8 && a.y + a.height + 8 > b.y;
}

/** Move only a callout, preserving graph coordinates and full quantitative labels. */
export function placeAnnotation(box: AnnotationBox, obstacles: AnnotationBox[], direction: 'above' | 'below'): AnnotationBox {
  const placed = { ...box };
  const increment = direction === 'above' ? -48 : 64;
  // Each pass goes beyond at least one obstacle; finite input always finds free space.
  while (obstacles.some(obstacle => boxesOverlap(placed, obstacle))) placed.y += increment;
  return placed;
}

export const warehouseStockLabel = (stockQty?: number) => stockQty === undefined
  ? 'Запас не задан' : `Доступный запас: ${formatKpscNumber(stockQty)} шт`;

export function WarehouseGlyph({ title, stockQty }: { title: string; stockQty?: number }) {
  const label = warehouseStockLabel(stockQty);
  return <g className="kpsc-warehouse" role="img" aria-label={`Склад. ${stockQty === undefined ? 'Доступный запас не задан' : label}. ${title}`}>
    <polygon points="0,24 90,0 180,24 180,80 0,80" />
    <text x="12" y="44" className="node-title">{title.length > 22 ? title.slice(0,21)+'…' : title}</text>
    <text x="12" y={label.length > 24 ? 60 : 66}>
      {label.length > 24 ? <><tspan x="12">Доступный запас:</tspan><tspan x="12" dy="16">{formatKpscNumber(stockQty!)} шт</tspan></> : label}
    </text>
  </g>;
}

function PileIcon() {
  const patternId = useId();
  return <>
    <defs><pattern id={patternId} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <path d="M0 0V4" stroke="var(--diagram-line)" strokeWidth=".75" />
    </pattern></defs>
    <path className="kpsc-pile-base" d="M0 26C-1 21 3 17 8 15C9 6 17 1 24 3C31 1 35 8 36 14C43 16 44 22 40 26Q20 30 0 26Z" />
    <path d="M0 26C-1 21 3 17 8 15C9 6 17 1 24 3C31 1 35 8 36 14C43 16 44 22 40 26Q20 30 0 26Z" fill={`url(#${patternId})`} />
  </>;
}

function activateFromKeyboard(event: KeyboardEvent<SVGGElement>, activate: () => void) {
  if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); }
}

export function WipPileGlyph({ edgeId, quantity, x, y, scale = 1, onSelect }: {
  edgeId: string; quantity: number; x: number; y: number; scale?: number; onSelect: (id: string) => void;
}) {
  const label = `НЗП на старте: ${formatKpscNumber(quantity)} шт`;
  const width = 60 + label.length * 7.3;
  return <g className="kpsc-wip" transform={`translate(${x},${y})`} role="button" tabIndex={0}
    aria-label={`НЗП на старте связи: ${formatKpscNumber(quantity)} шт`} data-edge-id={edgeId}
    onClick={event => { event.stopPropagation(); onSelect(edgeId); }}
    onPointerDown={event => event.stopPropagation()}
    onKeyDown={event => activateFromKeyboard(event, () => onSelect(edgeId))}>
    <title>{label}. Количество на начало смены относится к этой связи; не текущая очередь.</title>
    <rect className="kpsc-annotation-hit" x="-4" y={-(44 / scale - 30) / 2} width={Math.max(width, 44 / scale)} height={44 / scale} />
    <PileIcon />
    <text x="52" y="21">{label}</text>
  </g>;
}

export function KpscLegend() {
  const [initiallyOpen] = useState(() => !window.matchMedia?.('(max-width: 1023px)').matches);
  return <details className="kpsc-legend" open={initiallyOpen}>
    <summary>Обозначения КПСЦ</summary>
    <div className="kpsc-legend-items">
      <span><svg viewBox="0 0 44 32" aria-hidden="true"><path d="M1 10L22 1L43 10V31H1Z" /></svg>Склад</span>
      <span><svg viewBox="0 0 44 32" aria-hidden="true"><rect x="1" y="2" width="42" height="28" rx="2" /></svg>Операция</span>
      <span><svg viewBox="0 0 44 32" aria-hidden="true"><path d="M1 16H41M34 10L42 16L34 22" fill="none" /></svg>Материальный поток</span>
      <span><svg viewBox="-2 -1 48 34" aria-hidden="true"><PileIcon /></svg>Временное хранение — стартовый НЗП</span>
    </div>
    <p>Доступный запас относится к складу; НЗП на старте относится к конкретной связи.</p>
    <p>На связях без отметки стартовый НЗП не задан. Отметка показывает количество на начало смены; текущая очередь и правила хранения из неё не следуют.</p>
  </details>;
}
