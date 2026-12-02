import { describe, expect, it } from 'vitest';
import { analyzeSheet } from '../../engine';
import { createEmptySheet } from '../../data/defaultConfigs';
import { localAcceptance, parseNumericDraft, visibleOutput } from './model';

describe('metric input and provenance boundaries', () => {
  it('preserves empty or partial numeric drafts instead of turning them into zero', () => {
    expect(parseNumericDraft('')).toMatchObject({ ok: false });
    expect(parseNumericDraft('-')).toMatchObject({ ok: false });
    expect(parseNumericDraft('1e')).toMatchObject({ ok: false });
    expect(parseNumericDraft('Infinity')).toMatchObject({ ok: false });
    expect(parseNumericDraft('1,5')).toEqual({ ok: true, value: 1.5 });
    expect(parseNumericDraft('0')).toEqual({ ok: true, value: 0 });
  });
  it('keeps missing supply different from a measured zero and never accepts unavailable output', () => {
    const sheet = createEmptySheet('s');
    const analysis = analyzeSheet(sheet);
    expect(visibleOutput(sheet, analysis, false)).toBeNull();
    expect(localAcceptance(sheet, analysis, false).every(item => item.passed)).toBe(false);
  });
  it('hides derived numbers while an invalid string draft is present', () => {
    const sheet = createEmptySheet('s');
    sheet.nodes.find(node => node.kind === 'warehouse')!.stockQty = 0;
    const analysis = analyzeSheet(sheet);
    expect(visibleOutput(sheet, analysis, false)).toBe(0);
    expect(visibleOutput(sheet, analysis, true)).toBeNull();
  });
});
