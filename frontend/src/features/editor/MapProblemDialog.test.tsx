// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { MapProblemDialog, type MapProblemGuard } from './MapProblemDialog';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(cleanup);
function setup({ strictMode = false } = {}) {
  let guard: MapProblemGuard | null = null;
  const props = { objectTitle: 'Сборка', onClose: vi.fn(), onSaved: vi.fn(), onSave: vi.fn(async () => {}),
    onGuardChange: (value: MapProblemGuard | null) => { guard = value; } };
  const dialog = <MapProblemDialog {...props} />;
  const view = render(strictMode ? <StrictMode>{dialog}</StrictMode> : dialog);
  const fill = () => {
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Очередь у стола' } });
    fireEvent.change(screen.getByLabelText('Вид потери (Muda)'), { target: { value: 'Ожидание' } });
  };
  return { props, fill, guard: () => guard!, unmount: view.unmount };
}
describe('map problem dialog', () => {
  it('requires explicit Muda and observation and focuses the first invalid field', () => {
    const { props } = setup();
    expect(document.activeElement).toBe(screen.getByLabelText('Наблюдение'));
    expect((screen.getByLabelText('Вид потери (Muda)') as HTMLSelectElement).value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
    expect(props.onSave).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Наблюдение').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(screen.getByLabelText('Наблюдение'));
  });
  it('keeps dirty input on Escape and requires an explicit discard before navigation', () => {
    const { fill, guard, props } = setup(); fill();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(screen.getByRole('button', { name: 'Продолжить ввод' })).toBeTruthy();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Очередь у стола');
    const navigate = vi.fn(); act(() => guard()(navigate));
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить и перейти' }));
    expect(navigate).toHaveBeenCalledOnce(); expect(props.onSave).not.toHaveBeenCalled();
  });
  it('blocks duplicate submission and Escape while saving', async () => {
    const { fill, props } = setup(); fill();
    let finish!: () => void; props.onSave.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const save = screen.getByRole('button', { name: 'Сохранить черновик' });
    fireEvent.click(save); fireEvent.click(save);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(props.onSave).toHaveBeenCalledTimes(1); expect(props.onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Сохраняем…')).toBeTruthy();
    await act(async () => finish()); expect(props.onSaved).toHaveBeenCalledOnce();
  });
  it.each([false, true])('cancels navigation after a local save error, retains input and allows retry (StrictMode: %s)', async strictMode => {
    const { fill, props, guard } = setup({ strictMode }); fill();
    props.onSave.mockRejectedValueOnce(new Error('Диск заполнен'));
    const navigate = vi.fn(); act(() => guard()(navigate));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить и перейти' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Диск заполнен');
    expect(navigate).not.toHaveBeenCalled(); expect(props.onSaved).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Наблюдение') as HTMLTextAreaElement).value).toBe('Очередь у стола');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await act(async () => {});
    expect(props.onSaved).toHaveBeenCalledOnce(); expect(navigate).not.toHaveBeenCalled();
  });
  it.each([false, true])('saves a valid draft before the requested navigation (StrictMode: %s)', async strictMode => {
    const { fill, props, guard } = setup({ strictMode }); fill();
    const navigate = vi.fn(); act(() => guard()(navigate));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить и перейти' }));
    await act(async () => {});
    expect(props.onSave).toHaveBeenCalledWith({ observation: 'Очередь у стола', mudaType: 'Ожидание', hypothesis: '' });
    expect(props.onSaved).toHaveBeenCalledOnce(); expect(navigate).toHaveBeenCalledOnce();
  });
  it.each([false, true])('cancels a pending save-and-leave continuation after unmount (StrictMode: %s)', async strictMode => {
    const { fill, props, guard, unmount } = setup({ strictMode }); fill();
    let finish!: () => void;
    props.onSave.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const navigate = vi.fn(); act(() => guard()(navigate));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить и перейти' }));
    expect(props.onSave).toHaveBeenCalledOnce();
    unmount();
    expect(guard()).toBeNull();
    await act(async () => finish());
    expect(props.onSaved).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });
  it('returns an incomplete save-and-navigate to the first invalid field', () => {
    const { guard, props } = setup();
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Очередь' } });
    const navigate = vi.fn(); act(() => guard()(navigate));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить и перейти' }));
    expect(navigate).not.toHaveBeenCalled(); expect(props.onSave).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByLabelText('Вид потери (Muda)'));
  });
});
