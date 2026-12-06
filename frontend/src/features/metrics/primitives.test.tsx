// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { DraftContext, DraftScopeContext, NumberField, type NumericDraft } from './primitives';

afterEach(cleanup);

function pendingSave() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((success, failure) => { resolve = success; reject = failure; });
  return { promise, resolve, reject };
}

describe('numeric draft persistence', () => {
  it('clears the scoped cache before reporting a draft cancelled by Escape', () => {
    const cache = new Map<string, NumericDraft>();
    const dirtyOnCleanReport: boolean[] = [];
    const report = (_id: string, invalid: boolean) => { if (!invalid) dirtyOnCleanReport.push(cache.has('sheet:quantity')); };
    render(<DraftContext.Provider value={report}><DraftScopeContext.Provider value={{ scope: 'sheet', cache }}>
      <NumberField label="Количество" fieldKey="quantity" value={3} onCommit={vi.fn()} step={1} />
    </DraftScopeContext.Provider></DraftContext.Provider>);
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '-' } });
    expect(cache.has('sheet:quantity')).toBe(true);
    fireEvent.keyDown(screen.getByLabelText('Количество'), { key: 'Escape' });
    expect(dirtyOnCleanReport).toEqual([false]);
  });

  it.each(['5', '4'])('does not acknowledge a newer remounted stepped draft %s as the previous step', async newer => {
    const pending = pendingSave(), cache = new Map<string, NumericDraft>(), report = vi.fn();
    const component = () => <DraftContext.Provider value={report}><DraftScopeContext.Provider value={{ scope: 'sheet', cache }}>
      <NumberField label="Количество" value={3} onCommit={() => pending.promise} step={1} />
    </DraftScopeContext.Provider></DraftContext.Provider>;
    const view = render(component());
    fireEvent.click(screen.getByRole('button', { name: 'Увеличить количество' }));
    expect(cache.get('sheet:Количество')?.text).toBe('4');
    view.unmount(); render(component());
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: newer } });
    await act(async () => pending.resolve());
    expect(cache.get('sheet:Количество')).toMatchObject({ text: newer, dirty: true });
    expect(report).toHaveBeenLastCalledWith('sheet:Количество', true);
  });

  it('acknowledges a successful save after unmount and notifies reload safety before remount', async () => {
    const pending = pendingSave(), report = vi.fn(), changed = vi.fn();
    const cache = new Map<string, NumericDraft>();
    const component = (value: number) => <DraftContext.Provider value={report}>
      <DraftScopeContext.Provider value={{ scope: 'sheet', cache, onDraftStateChange: changed }}>
        <NumberField label="Количество" fieldKey="quantity" value={value} onCommit={() => pending.promise} />
      </DraftScopeContext.Provider>
    </DraftContext.Provider>;
    const view = render(component(3));
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '7' } }); fireEvent.blur(screen.getByLabelText('Количество'));
    view.unmount(); changed.mockClear();
    await act(async () => pending.resolve());
    expect(cache.has('sheet:quantity')).toBe(false);
    expect(changed).toHaveBeenCalledOnce();
    expect(report).toHaveBeenLastCalledWith('sheet:quantity', false);
    render(component(7));
    expect((screen.getByLabelText('Количество') as HTMLInputElement).value).toBe('7');
    expect(cache.size).toBe(0);
  });

  it('cleans the restored instance when its pending revision succeeds after remount', async () => {
    const pending = pendingSave(), cache = new Map<string, NumericDraft>(), firstReport = vi.fn(), secondReport = vi.fn();
    const component = (value: number, report = firstReport) => <DraftContext.Provider value={report}><DraftScopeContext.Provider value={{ scope: 'sheet', cache }}>
      <NumberField label="Количество" value={value} onCommit={() => pending.promise} />
    </DraftScopeContext.Provider></DraftContext.Provider>;
    const view = render(component(3));
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '7' } }); fireEvent.blur(screen.getByLabelText('Количество'));
    view.unmount(); const second = render(component(7, secondReport));
    await act(async () => pending.resolve());
    expect(secondReport).toHaveBeenLastCalledWith('sheet:Количество', false);
    second.rerender(component(9, secondReport));
    expect((screen.getByLabelText('Количество') as HTMLInputElement).value).toBe('9');
    expect(cache.size).toBe(0);
  });

  it.each(['9', '7'])('retains a newer remounted draft (%s), including a new revision with the submitted text', async newer => {
    const pending = pendingSave(), report = vi.fn();
    const cache = new Map<string, NumericDraft>();
    const component = () => <DraftContext.Provider value={report}>
      <DraftScopeContext.Provider value={{ scope: 'sheet', cache }}><NumberField label="Количество" value={3} onCommit={() => pending.promise} /></DraftScopeContext.Provider>
    </DraftContext.Provider>;
    const view = render(component());
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '7' } }); fireEvent.blur(screen.getByLabelText('Количество'));
    view.unmount(); const second = render(component());
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: newer } });
    await act(async () => pending.resolve());
    expect(cache.get('sheet:Количество')).toMatchObject({ text: newer, dirty: true });
    expect(report).toHaveBeenLastCalledWith('sheet:Количество', true);
    second.unmount(); render(component());
    expect((screen.getByLabelText('Количество') as HTMLInputElement).value).toBe(newer);
  });
  it('keeps its accessible label separate from an invalid draft error', () => {
    render(<NumberField label="Количество" value={3} onCommit={vi.fn()} />);
    const input = screen.getByLabelText('Количество');
    fireEvent.change(input, { target: { value: 'bad' } });
    expect(screen.getByRole('textbox', { name: 'Количество' })).toBe(input);
    expect(screen.getByLabelText('Количество', { exact: true })).toBe(input);
  });
  it('retains the attempted value and permits retry when saving fails', async () => {
    const pending = pendingSave();
    const onCommit = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined);
    render(<NumberField label="Количество" value={3} onCommit={onCommit} />);
    const field = screen.getByLabelText('Количество') as HTMLInputElement;
    fireEvent.change(field, { target: { value: '7' } }); fireEvent.blur(field);
    await act(async () => pending.reject(new Error('Не удалось сохранить')));
    expect(screen.getByText('Не удалось сохранить')).toBeTruthy();
    expect(field.value).toBe('7');
    fireEvent.blur(field);
    await act(async () => {});
    expect(onCommit).toHaveBeenLastCalledWith(7);
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Не удалось сохранить')).toBeNull();
  });

  it('keeps a failed draft cached without marking an unmounted field invalid', async () => {
    const pending = pendingSave(); const report = vi.fn();
    const cache = new Map<string, NumericDraft>();
    const view = render(<DraftContext.Provider value={report}>
      <DraftScopeContext.Provider value={{ scope: 'sheet', cache }}>
        <NumberField label="Количество" value={3} onCommit={() => pending.promise} />
      </DraftScopeContext.Provider>
    </DraftContext.Provider>);
    fireEvent.change(screen.getByLabelText('Количество'), { target: { value: '7' } });
    fireEvent.blur(screen.getByLabelText('Количество'));
    view.unmount(); report.mockClear();
    await act(async () => pending.reject(new Error('Не удалось сохранить')));
    expect(report).not.toHaveBeenCalled();
    expect(cache.get('sheet:Количество')).toMatchObject({ text: '7', dirty: true });
  });

  it('does not clear a newer incomplete draft when a previous save finishes', async () => {
    const pending = pendingSave(); const report = vi.fn();
    render(<DraftContext.Provider value={report}><NumberField label="Количество" value={3} onCommit={() => pending.promise} /></DraftContext.Provider>);
    const field = screen.getByLabelText('Количество') as HTMLInputElement;
    fireEvent.change(field, { target: { value: '7' } }); fireEvent.blur(field);
    fireEvent.change(field, { target: { value: '-' } });
    await act(async () => pending.resolve());
    expect(field.value).toBe('-');
    expect(field.getAttribute('aria-invalid')).toBe('false');
    expect(report).toHaveBeenLastCalledWith(expect.any(String), true);
    fireEvent.blur(field);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(report).toHaveBeenLastCalledWith(expect.any(String), true);
  });
});
