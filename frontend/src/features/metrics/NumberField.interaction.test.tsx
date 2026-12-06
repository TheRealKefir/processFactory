// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DraftContext, DraftScopeContext, NumberField, type NumericDraft } from './primitives';

afterEach(cleanup);

describe('metrics numeric intermediate input', () => {
  it.each(['', '-', 'bad'])('makes %j stale immediately without announcing a parse error before blur', raw => {
    const report = vi.fn(), commit = vi.fn();
    const cache = new Map<string, NumericDraft>();
    render(<DraftContext.Provider value={report}><DraftScopeContext.Provider value={{ scope: 'scope', cache }}>
      <NumberField label="Количество" fieldKey="quantity" value={3} onCommit={commit} />
    </DraftScopeContext.Provider></DraftContext.Provider>);
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Количество' });
    fireEvent.change(field, { target: { value: raw } });
    expect(field.value).toBe(raw);
    expect(report).toHaveBeenLastCalledWith('scope:quantity', true);
    expect(cache.get('scope:quantity')).toMatchObject({ text: raw, dirty: true, error: '' });
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(screen.getByText('Не применено')).toBeTruthy();
    expect(commit).not.toHaveBeenCalled();
    fireEvent.blur(field);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBeTruthy();
    expect(field.value).toBe(raw);
    expect(commit).not.toHaveBeenCalled();
  });

  it('announces an invalid submission on Enter and clears the error as soon as input is corrected', () => {
    const report = vi.fn(), commit = vi.fn();
    render(<DraftContext.Provider value={report}><NumberField label="Количество" value={3} max={9} onCommit={commit} /></DraftContext.Provider>);
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Количество' });
    fireEvent.change(field, { target: { value: '12' } });
    expect(field.getAttribute('aria-invalid')).toBe('false');
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(field.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(field, { target: { value: '8' } });
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(report).toHaveBeenLastCalledWith(expect.any(String), true);
    expect(commit).not.toHaveBeenCalled();
  });

  it('uses Escape only to cancel this field without closing its enclosing workspace surface', () => {
    const outerKey = vi.fn(), report = vi.fn();
    render(<div onKeyDown={outerKey}><DraftContext.Provider value={report}>
      <NumberField label="Количество" value={3} onCommit={vi.fn()} />
    </DraftContext.Provider></div>);
    const field = screen.getByRole<HTMLInputElement>('textbox', { name: 'Количество' });
    fireEvent.change(field, { target: { value: '-' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(field.value).toBe('3');
    expect(report).toHaveBeenLastCalledWith(expect.any(String), false);
    expect(outerKey).not.toHaveBeenCalled();
  });
});
