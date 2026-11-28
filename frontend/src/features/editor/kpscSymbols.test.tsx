// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ProcessEdge } from '../../types/domain';
import { KpscLegend, WipPileGlyph, WarehouseGlyph, getEdgeAnnotationLanes, getInitialWip } from './kpscSymbols';

const edge = (id: string): ProcessEdge => ({
  id, from: 'from', to: 'to', method: 'Вручную', timeValue: 5, timeUnit: 'сек',
  batchSize: 2, bufferCapacity: 9, costRub: 0,
});
afterEach(cleanup);

describe('KPSC symbol semantics', () => {
  it('distinguishes missing startup WIP from explicit zero and positive quantity', () => {
    expect(getInitialWip({}, 'edge-1')).toBeUndefined();
    expect(getInitialWip({ 'edge-1': 0 }, 'edge-1')).toBe(0);
    expect(getInitialWip({ 'edge-1': 3 }, 'edge-1')).toBe(3);
    expect(getInitialWip({ 'other-edge': 3 }, 'edge-1')).toBeUndefined();
  });

  it('does not render malformed startup quantities as zero', () => {
    expect(getInitialWip({ 'edge-1': -1 }, 'edge-1')).toBeUndefined();
    expect(getInitialWip({ 'edge-1': Number.NaN }, 'edge-1')).toBeUndefined();
    expect(getInitialWip({ 'edge-1': Number.POSITIVE_INFINITY }, 'edge-1')).toBeUndefined();
  });

  it('assigns deterministic separate rows only to overlapping edge callouts', () => {
    const edges = [edge('a'), edge('b'), edge('c')];
    expect(getEdgeAnnotationLanes(edges, [
      { left: 100, right: 220 }, { left: 120, right: 230 }, { left: 400, right: 450 },
    ])).toEqual([0, 1, 0]);
    expect(getEdgeAnnotationLanes(edges, [
      { left: 100, right: 220 }, { left: 120, right: 230 }, { left: 400, right: 450 },
    ])).toEqual([0, 1, 0]);
  });

  it('announces warehouse stock as available supply, not WIP', () => {
    const { rerender } = render(<svg><WarehouseGlyph stockQty={undefined} title="Склад деталей" /></svg>);
    expect(screen.getByRole('img', { name: 'Склад. Доступный запас не задан. Склад деталей' })).toBeInTheDocument();
    rerender(<svg><WarehouseGlyph stockQty={0} title="Склад деталей" /></svg>);
    expect(screen.getByRole('img', { name: 'Склад. Доступный запас: 0 шт. Склад деталей' })).toBeInTheDocument();
  });

  it('labels and selects an explicit startup-WIP symbol by its source edge id', () => {
    const onSelect = vi.fn();
    render(<svg><WipPileGlyph edgeId="edge-1" quantity={3} x={10} y={20} onSelect={onSelect} /></svg>);
    const pile = screen.getByRole('button', { name: 'НЗП на старте связи: 3 шт' });
    expect(pile.querySelector('text')?.textContent).toBe('НЗП на старте: 3 шт');
    fireEvent.click(pile);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith('edge-1');
  });

  it('explains the distinct scope of warehouse stock and edge startup WIP', () => {
    render(<KpscLegend />);
    expect(screen.getByText('Доступный запас относится к складу; НЗП на старте относится к конкретной связи.')).toBeInTheDocument();
    expect(screen.getByText('Временное хранение — стартовый НЗП')).toBeInTheDocument();
  });
});
