// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { checkpointHierarchyEntry, type HierarchyHistoryTicket } from './hierarchyHistory';
import type { HierarchyHistory } from '../features/editor/useHierarchyNavigation';
const ticket:HierarchyHistoryTicket={scope:'owner:g1:project:sheet',index:7,hash:'#view=editor'};
const value:HierarchyHistory={scope:ticket.scope,entry:{focus:{kind:'sheet'},ancestors:[],selection:['a'],viewport:{x:11,y:22,scale:1.3},scrollY:0,trigger:null}};
afterEach(()=>history.replaceState(null,'','/'));
it('updates only current H presentation and preserves independent history metadata',()=>{
 const metadata={pfNavigationIndex:7,pfSpotlightOrigin:{targetId:'origin'},pfWorkspace:{analysisSection:'shift'},unrelated:'keep'};
 history.replaceState(metadata,'',ticket.hash);expect(checkpointHierarchyEntry(ticket,value)).toBe(true);
 expect(history.state).toEqual({...metadata,pfHierarchy:value});
});
it.each(['new-index','new-hash','foreign-scope','legacy-no-index'] as const)('refuses a late checkpoint against %s',change=>{
 const state=change==='legacy-no-index'?{sentinel:true}:{pfNavigationIndex:change==='new-index'?8:7,sentinel:true};
 history.replaceState(state,'',change==='new-hash'?'#view=metrics':ticket.hash);
 expect(checkpointHierarchyEntry(ticket,change==='foreign-scope'?{...value,scope:'owner:g2:project:sheet'}:value)).toBe(false);
 expect(history.state).toEqual(state);
});
it('cannot overwrite the destination of a same-hash push with the previous entry ticket',()=>{
 history.replaceState({pfNavigationIndex:7},'',ticket.hash);
 history.pushState({pfNavigationIndex:8,pfHierarchy:{...value,entry:{...value.entry,selection:['b']}}},'',ticket.hash);
 const destination=structuredClone(history.state);
 expect(checkpointHierarchyEntry(ticket,value)).toBe(false);expect(history.state).toEqual(destination);
});
