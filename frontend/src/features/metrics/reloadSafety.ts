import type { MetricsDraftCache } from './types';

/** Counts only input that would be lost by reloading; calculated-result freshness is separate. */
export function metricsReloadSafe(cache: MetricsDraftCache, projectId: string, sheetId: string): boolean {
  const key = `${projectId}:${sheetId}`;
  if ([...cache.numeric].some(([id, draft]) => id.startsWith(`${key}:`) && draft.dirty)) return false;
  const losses = cache.losses.get(key);
  if (losses?.dirty || Object.values(losses?.drafts ?? {}).some(draft => draft.dirty)) return false;
  return (cache.pending?.get(`metrics:${key}`) ?? 0) === 0;
}
