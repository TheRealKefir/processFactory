import type { HierarchyHistory } from '../features/editor/useHierarchyNavigation';

/** Identity of one browser entry, including same-URL hierarchy navigation. */
export interface HierarchyHistoryTicket { scope: string; index: number; hash: string }

/** Checkpoint only the captured current entry; never the destination of a late effect. */
export function checkpointHierarchyEntry(ticket: HierarchyHistoryTicket, presentation: HierarchyHistory): boolean {
 if (presentation.scope !== ticket.scope || location.hash !== ticket.hash || history.state?.pfNavigationIndex !== ticket.index) return false;
 if (JSON.stringify(history.state.pfHierarchy) !== JSON.stringify(presentation)) {
  history.replaceState({ ...history.state, pfHierarchy: presentation }, '');
 }
 return true;
}
