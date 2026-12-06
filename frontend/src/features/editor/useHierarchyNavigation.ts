import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HierarchyFocus } from '../../hierarchy/types';
import type { ProcessSheet } from '../../types/domain';
import { hierarchyPath, recoverHierarchyFocus } from './hierarchyModel';
import type { HierarchyDraftCache } from './HierarchyDialog';
import type { HierarchyHistoryTicket } from '../../app/hierarchyHistory';

type HierarchyDisplayMode = 'flat' | 'hierarchy';
export interface HierarchyPresentation {
 focus: HierarchyFocus; ancestors: string[]; selection: string[];
 viewport: { x: number; y: number; scale: number }; scrollY: number; trigger: string | null;
 mode?: HierarchyDisplayMode;
}
export interface HierarchySessionCache { views: Map<string, HierarchyPresentation>; drafts: Map<string, HierarchyDraftCache> }
export function createHierarchySession(): HierarchySessionCache { return { views: new Map(), drafts: new Map() }; }
export interface HierarchyHistory { scope: string; entry: HierarchyPresentation }
interface Input {
 scope: string; sheet: ProcessSheet; cache: HierarchySessionCache; selectedIds: string[];
 viewport: HierarchyPresentation['viewport']; onSelect: (id: string | null, additive?: boolean) => void;
 onViewport: (viewport: HierarchyPresentation['viewport']) => void;
 onHistory?: (previous: HierarchyHistory, next: HierarchyHistory) => void;
 spotlightId?: string; projectId?: string; historyTraversal?: boolean; onRestore?: () => void;
 entryTicket?: HierarchyHistoryTicket; onPresentation?: (value: HierarchyHistory) => void;
 onTransition?: (commit: () => void) => void;
}
const root: HierarchyFocus = { kind: 'sheet' };
function readHistory(scope: string): HierarchyPresentation | undefined {
 const h = history.state?.pfHierarchy as HierarchyHistory | undefined;
 if (h?.scope !== scope || !h.entry || !Array.isArray(h.entry.ancestors) || !Array.isArray(h.entry.selection)) return undefined;
 const f = h.entry.focus;
 return f && (f.kind === 'sheet' || f.kind === 'container' && typeof f.containerId === 'string' || f.kind === 'group' && typeof f.groupId === 'string') ? h.entry : undefined;
}
const focusKey = (focus: HierarchyFocus) => JSON.stringify(focus);

/** Owner-generation-scoped presentation state never enters a document command or input hash. */
export function useHierarchyNavigation(input: Input) {
 const { scope, sheet, cache } = input;
 const rootEntry = (current: Input = input): HierarchyPresentation => ({ focus: root, ancestors: [], selection: [], viewport: current.viewport,
  scrollY: 0, trigger: null, mode: current.sheet.hierarchy ? 'hierarchy' : 'flat' });
 const initial = useRef(input.historyTraversal ? readHistory(scope) : cache.views.get(scope) ?? readHistory(scope));
 const mounted = useRef(true), frame = useRef<number | undefined>(undefined);
 useEffect(() => {
  mounted.current = true;
  return () => { mounted.current = false; if (frame.current !== undefined) cancelAnimationFrame(frame.current); };
 }, []);
 const [stored, setStored] = useState(() => initial.current ?? rootEntry());
 const recovered = recoverHierarchyFocus(sheet, stored.focus, stored.ancestors);
 const spotlightNode = sheet.nodes.find(n => n.id === input.spotlightId), spotlightGroup = sheet.groups.find(g => g.id === input.spotlightId);
 const spotlightFocus: HierarchyFocus | undefined = input.spotlightId ? spotlightNode?.kind === 'step' && spotlightNode.stationGroupId
  ? { kind: 'group', groupId: spotlightNode.stationGroupId } : spotlightGroup ? { kind: 'group', groupId: spotlightGroup.id }
   : (() => { const c = sheet.hierarchy?.containers.find(c => c.memberEntityIds.includes(input.spotlightId!)); return c ? { kind: 'container', containerId: c.id } as HierarchyFocus : root; })() : undefined;
 const focus = spotlightFocus ?? recovered.focus;
 const mode = spotlightFocus ? 'hierarchy' : focus.kind === 'sheet' && !sheet.hierarchy ? 'flat' : stored.mode ?? 'hierarchy';
 const path = hierarchyPath(sheet, focus), heading = useRef<HTMLHeadingElement>(null), live = useRef(input); live.current = input;
 const [announcement, setAnnouncement] = useState('');
 const levels = useRef(new Map<string, HierarchyPresentation>());
 const restoring = useRef<HierarchyPresentation | null>(null);
 const snapshot = (): HierarchyPresentation => ({ focus: recovered.focus, mode,
  ancestors: hierarchyPath(sheet, recovered.focus).slice(1).map(p => p.id),
  selection: [...input.selectedIds], viewport: input.viewport, scrollY: window.scrollY,
  trigger: document.activeElement instanceof HTMLElement ? document.activeElement.dataset.hierarchyTrigger ?? null : null });
 const currentPresentation = useRef(snapshot); currentPresentation.current = snapshot;
 const presentationReady = () => !restoring.current || JSON.stringify(restoring.current.selection) === JSON.stringify(live.current.selectedIds)
  && JSON.stringify(restoring.current.viewport) === JSON.stringify(live.current.viewport);
 const getPresentation = () => !mounted.current || live.current.spotlightId || !presentationReady() ? null : { scope, entry: currentPresentation.current() };
 useEffect(() => {
  const value = getPresentation(); if (!value) return;
  restoring.current = null; cache.views.set(scope, value.entry); input.onPresentation?.(value);
 }, [scope, focus, mode, input.selectedIds, input.viewport, input.spotlightId, input.onPresentation, sheet]);
 useEffect(() => {
  if (!recovered.recovered) return;
  setAnnouncement('Прежний уровень недоступен. Открыт ближайший сохранившийся уровень.');
  setStored(current => ({ ...current, focus: recovered.focus, ancestors: path.slice(1).map(p => p.id) }));
 }, [sheet, recovered.recovered]);

 const restore = (entry: HierarchyPresentation) => {
  const current = live.current;
  const existing = new Set([...current.sheet.groups, ...current.sheet.nodes, ...current.sheet.edges, ...current.sheet.stickies, ...(current.sheet.hierarchy?.containers ?? [])].map(item => item.id));
  const selection = [...new Set(entry.selection)].filter(id => existing.has(id));
  const recovery = recoverHierarchyFocus(current.sheet, entry.focus, entry.ancestors);
  const effective = recovery.focus;
  setAnnouncement(recovery.recovered ? 'Прежний уровень недоступен. Открыт ближайший сохранившийся уровень.' : '');
  const target = { ...entry, focus: effective, selection }; restoring.current = target;
  setStored(target); current.onRestore?.(); current.onSelect(null);
  selection.forEach((id, index) => current.onSelect(id, index > 0)); current.onViewport(entry.viewport);
  if (frame.current !== undefined) cancelAnimationFrame(frame.current);
  frame.current = requestAnimationFrame(() => {
   if (!mounted.current || live.current.scope !== scope) return;
   const trigger = entry.trigger ? [...document.querySelectorAll<HTMLElement>('[data-hierarchy-trigger]')].find(element => element.dataset.hierarchyTrigger === entry.trigger) : undefined;
   (trigger ?? heading.current)?.focus({ preventScroll: true }); if (entry.scrollY) window.scrollTo?.(0, entry.scrollY);
  });
 };
 useLayoutEffect(() => { if (initial.current && !input.spotlightId) restore(initial.current); }, []);
 useEffect(() => {
  if (input.entryTicket) return;
  const change = () => {
   const current = live.current, params = new URLSearchParams(location.hash.slice(1));
   if (params.get('sheet') && params.get('sheet') !== current.sheet.id || current.projectId && params.get('project') && params.get('project') !== current.projectId) return;
   if (params.get('view') && !['editor', 'vsm'].includes(params.get('view')!)) return;
   // Legacy history has no H metadata: it means root/flat, never the latest cached nested level.
   restore(readHistory(scope) ?? { ...rootEntry(current), viewport: { x: 20, y: 20, scale: 1 } });
  };
  window.addEventListener('popstate', change); return () => window.removeEventListener('popstate', change);
 }, [scope, input.entryTicket]);
 const acceptedEntry = useRef(input.entryTicket);
 useLayoutEffect(() => {
  const ticket = input.entryTicket;
  if (!ticket || acceptedEntry.current?.index === ticket.index && acceptedEntry.current?.hash === ticket.hash && acceptedEntry.current?.scope === ticket.scope) return;
  acceptedEntry.current = ticket;
  if (!input.historyTraversal || input.spotlightId || location.hash !== ticket.hash || history.state?.pfNavigationIndex !== ticket.index) return;
  restore(readHistory(scope) ?? { ...rootEntry(live.current), viewport: { x: 20, y: 20, scale: 1 } });
 }, [input.entryTicket, input.historyTraversal]);
 const commitNavigation = (next: HierarchyFocus, requestedMode?: HierarchyDisplayMode) => {
  if (!mounted.current || live.current.scope !== scope) return;
  if (focusKey(next) === focusKey(focus) && (!requestedMode || requestedMode === mode)) return;
  const previous = currentPresentation.current(), nextPath = hierarchyPath(sheet, next);
  const currentIndex = nextPath.findIndex(crumb => focusKey(crumb.focus) === focusKey(previous.focus));
  const opened = currentIndex >= 0 ? nextPath[currentIndex + 1] : undefined;
  if (opened) {
   if (!previous.selection.includes(opened.id)) previous.selection = [opened.id];
   previous.trigger ??= `open:${opened.id}`;
  }
  levels.current.set(focusKey(previous.focus), previous);
  const remembered = levels.current.get(focusKey(next));
  const entry = remembered && (!requestedMode || remembered.mode === requestedMode) ? remembered : {
   focus: next, mode: requestedMode ?? (next.kind === 'sheet' && !sheet.hierarchy ? 'flat' : 'hierarchy'),
   ancestors: nextPath.slice(1).map(p => p.id), selection: [], viewport: { x: 20, y: 100, scale: 1 }, scrollY: 0, trigger: null,
  } satisfies HierarchyPresentation;
  input.onHistory?.({ scope, entry: previous }, { scope, entry }); cache.views.set(scope, entry); restore(entry);
 };
 const commitRef = useRef(commitNavigation); commitRef.current = commitNavigation;
 const navigate = (next: HierarchyFocus, requestedMode?: HierarchyDisplayMode) => {
  const commit = () => { if (mounted.current && live.current.scope === scope) commitRef.current(next, requestedMode); };
  if (input.onTransition) input.onTransition(commit); else commit();
 };
 return { focus, path, heading, navigate, getPresentation, announcement, flatMode: mode === 'flat', showFlat: () => navigate(root, 'flat') };
}
