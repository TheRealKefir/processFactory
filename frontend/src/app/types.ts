import type { createClientStores } from '../store/clientStores';
export type ClientStores=Awaited<ReturnType<typeof createClientStores>>;
