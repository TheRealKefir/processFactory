// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { ApiClient } from '../../api/client';
import { createEmptyProject } from '../../data/defaultConfigs';
import { analyzeSheet } from '../../engine';
import { AcceptancePanel } from './AcceptancePanel';
import type { MetricsViewProps } from './types';

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function fixture() {
  const project = createEmptyProject('acceptance-project', 'guest', 'Проверка');
  const sheet = project.sheets[0]!;
  const api = new ApiClient({ fetch: vi.fn() });
  const props: MetricsViewProps = {
    project, sheet, analysis: analyzeSheet(sheet), analyses: {}, readOnly: true, role: 'checker', online: true, api,
    onEdit: vi.fn(async () => {}), onSheetChange: vi.fn(), onBack: vi.fn(), onFocus: vi.fn(),
    onSaveLoss: vi.fn(async () => {}), onDeleteLoss: vi.fn(async () => {}), onAddSheet: vi.fn(async () => {}),
    onSetBaseline: vi.fn(async () => {}), onSync: vi.fn(async () => {}), onSaveRun: vi.fn(async () => ({ id: 'unused' })),
  };
  return props;
}

it('distinguishes a loading acceptance history from a confirmed empty history', async () => {
  const props = fixture();
  let finish!: (page: Awaited<ReturnType<ApiClient['listAcceptanceChecks']>>) => void;
  vi.spyOn(props.api, 'listAcceptanceChecks').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(<AcceptancePanel {...props} stale={false} onClose={vi.fn()} onStatus={vi.fn()} />);
  expect(screen.getByRole('status').textContent).toMatch(/загружается история/i);
  expect(screen.queryByText('Сохранённых проверок пока нет.')).toBeNull();
  await act(async () => { finish({ items: [], total: 0, limit: 10, offset: 0 }); });
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('Сохранённых проверок пока нет.')).toBeTruthy();
});

it('shows history failure with retry while never presenting it as an empty audit', async () => {
  const props = fixture();
  vi.spyOn(props.api, 'listAcceptanceChecks').mockRejectedValue(new Error('История недоступна'));
  render(<AcceptancePanel {...props} stale={false} onClose={vi.fn()} onStatus={vi.fn()} />);
  await act(async () => {});
  expect(screen.getByRole('alert').textContent).toContain('История недоступна');
  expect(screen.queryByText('Сохранённых проверок пока нет.')).toBeNull();
  expect(screen.queryByText('Сохранённых проверок нет либо история недоступна.')).toBeNull();
  expect(screen.getByRole('button', { name: 'Обновить историю' })).toBeTruthy();
});

it('keeps local criteria available offline without suggesting that an unseen history is empty', () => {
  const props = fixture(); props.online = false;
  const list = vi.spyOn(props.api, 'listAcceptanceChecks');
  render(<AcceptancePanel {...props} stale={false} onClose={vi.fn()} onStatus={vi.fn()} />);
  expect(within(screen.getByRole('region', { name: 'Четыре локальных критерия' })).getByRole('table')).toBeTruthy();
  expect(screen.queryByText('Сохранённых проверок нет либо история недоступна.')).toBeNull();
  expect(screen.getByText(/История недоступна офлайн/)).toBeTruthy();
  expect(list).not.toHaveBeenCalled();
});
