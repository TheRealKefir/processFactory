import { ApiClient } from '../api/client';
import { openRepository } from '../storage/indexedDb';
import { openOfflineIdentityCache } from '../storage/offlineIdentity';
import { createAuthStore } from './useAuthStore';
import { createProjectStore, type AnalyzeSheet } from './useProjectStore';

interface ClientStoresOptions { databaseName?: string; api?: ApiClient; analyzeSheet?: AnalyzeSheet }
/** Одна композиция на workspace. Вызов производится перед монтированием UI. */
export async function createClientStores(options: ClientStoresOptions = {}) {
  const repository = await openRepository(options.databaseName);
  const identityCache = await openOfflineIdentityCache(options.databaseName ? `${options.databaseName}-identity` : undefined);
  const api = options.api ?? new ApiClient();
  let mayWrite = () => true;
  const useProjectStore = createProjectStore({ repository, api, analyzeSheet: options.analyzeSheet, canWrite: () => mayWrite() });
  const useAuthStore = createAuthStore({ api, identityCache, onOwnerChange: owner => {
    if (owner === null) useProjectStore.getState().clear();
    else return useProjectStore.getState().initialize(owner);
  } });
  mayWrite = () => useAuthStore.getState().user?.role !== 'checker';
  return { useAuthStore, useProjectStore, api, repository,
    close: () => { void useAuthStore.dispose().finally(() => identityCache.close()); useProjectStore.getState().clear(); repository.close(); } };
}
