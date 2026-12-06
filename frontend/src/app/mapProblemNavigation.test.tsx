// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../App';
import { createClientStores } from '../store/clientStores';
import { createEmptyProject } from '../data/defaultConfigs';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(cleanup);

it.each(['Сохранить и перейти', 'Продолжить ввод'])('preserves the Back destination after %s and then discarding the same map draft', async firstAction => {
  window.history.replaceState(null, '', '#view=projects');
  const stores = await createClientStores({ databaseName: `navigation-${crypto.randomUUID()}` });
  try {
    await stores.useAuthStore.getState().enterGuest();
    await waitFor(() => expect(stores.useProjectStore.getState().loading).toBe(false));
    await stores.useProjectStore.getState().openProject(createEmptyProject('navigation-project', 'guest'));
    render(<App stores={stores} />);
    fireEvent.click(screen.getByRole('button', { name: 'Новый процесс' }));
    await screen.findByRole('region', { name: 'Холст процесса' });
    const editorHash = window.location.hash;
    fireEvent.click(screen.getByRole('button', { name: 'КПСЦ' }));
    const mapHash = window.location.hash;
    fireEvent.click(screen.getByRole('button',{name:/^Объекты/}));fireEvent.click(within(screen.getByRole('complementary',{name:'Навигатор редактора'})).getByRole('button',{name:'Рабочее место 1'}));
    fireEvent.click(screen.getByText(/Проблемы ·/));fireEvent.click(screen.getByRole('button',{name:'Зафиксировать проблему'}));
    fireEvent.change(screen.getByLabelText('Наблюдение'), { target: { value: 'Запись перед Back' } });
    act(() => window.history.back());
    await screen.findByRole('region', { name: 'Несохранённая проблема' });
    await waitFor(() => expect(window.location.hash).toBe(mapHash));
    fireEvent.click(screen.getByRole('button', { name: firstAction }));
    expect(document.activeElement).toBe(screen.getByLabelText(firstAction === 'Сохранить и перейти' ? 'Вид потери (Muda)' : 'Наблюдение'));
    act(() => window.history.back());
    await screen.findByRole('region', { name: 'Несохранённая проблема' });
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить и перейти' }));
    await screen.findByRole('region', { name: 'Холст процесса' });
    expect(window.location.hash).toBe(editorHash);
    expect(stores.useProjectStore.getState().projects['navigation-project']!.losses).toEqual([]);
  } finally { stores.close(); }
});
