// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { createHierarchySession, useHierarchyNavigation, type HierarchyPresentation } from './useHierarchyNavigation';
import { hierarchyFixture } from './hierarchyFixture.testUtils';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); history.replaceState(null, '', '/'); });
function input() {
 return { scope: 'scope', sheet: hierarchyFixture(), cache: createHierarchySession(), selectedIds: [] as string[],
  viewport: { x: 0, y: 0, scale: 1 }, onSelect: vi.fn(), onViewport: vi.fn() };
}
const cached = (): HierarchyPresentation => ({ focus: { kind: 'container', containerId: 'p' }, ancestors: ['p'], selection: ['a'], viewport: { x: 10, y: 20, scale: 1 }, scrollY: 0, trigger: null });
it.each([null, {}, { pfHierarchy: { scope: 'another-owner', entry: cached() } }])('restores root when traversing an entry without matching H state: %j', state => {
 const props = input(), hook = renderHook(() => useHierarchyNavigation(props));
 act(() => hook.result.current.navigate({ kind: 'container', containerId: 'p' }));
 history.replaceState(state, '', '/'); act(() => window.dispatchEvent(new PopStateEvent('popstate', { state })));
 expect(hook.result.current.focus).toEqual({ kind: 'sheet' });
});
it('restores existing cached selection, filters missing and duplicate IDs, and preserves its viewport', () => {
 const props = input(); props.cache.views.set('scope', { ...cached(), selection: ['gone', 'a', 'a', 'e2'] });
 renderHook(() => useHierarchyNavigation(props));
 expect(props.onSelect.mock.calls).toEqual([[null], ['a', false], ['e2', true]]);
 expect(props.onViewport).toHaveBeenCalledWith(cached().viewport);
});
it('leaves spotlight selection and origin cache independent from mount restoration', () => {
 const props = input(), origin = cached(); props.cache.views.set('scope', origin);
 const hook = renderHook(() => useHierarchyNavigation({ ...props, spotlightId: 'a1' }));
 expect(hook.result.current.focus).toEqual({ kind: 'group', groupId: 'a' });
 expect(props.onSelect).not.toHaveBeenCalled(); expect(props.cache.views.get('scope')).toBe(origin);
});
it('selects the opened block on Up even when Open was not preceded by Select and restores its trigger', () => {
 const props = input(), frames: FrameRequestCallback[] = [];
 vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
 vi.stubGlobal('cancelAnimationFrame', vi.fn());
 const trigger = document.createElement('button'); trigger.dataset.hierarchyTrigger = 'open:p'; document.body.append(trigger);
 const hook = renderHook(() => useHierarchyNavigation(props));
 act(() => hook.result.current.navigate({ kind: 'container', containerId: 'p' }));
 act(() => hook.result.current.navigate({ kind: 'sheet' }));
 expect(props.onSelect).toHaveBeenCalledWith('p', false);
 act(() => frames.at(-1)?.(0)); expect(document.activeElement).toBe(trigger); trigger.remove();
});
it('ignores a cached nested level when mounting a legacy history entry after traversal', () => {
 const props=input();props.cache.views.set('scope',cached());
 const hook=renderHook(()=>useHierarchyNavigation({...props,historyTraversal:true}));
 expect(hook.result.current.focus).toEqual({kind:'sheet'});expect(props.onSelect).not.toHaveBeenCalledWith('a',false);
});
it('uses the current sheet when legacy traversal follows creation of its first hierarchy',()=>{
 const props=input(),flat=structuredClone(props.sheet);delete flat.hierarchy;
 const hook=renderHook(({sheet})=>useHierarchyNavigation({...props,sheet}),{initialProps:{sheet:flat}});
 expect(hook.result.current.flatMode).toBe(true);
 hook.rerender({sheet:props.sheet});history.replaceState(null,'','/');act(()=>window.dispatchEvent(new PopStateEvent('popstate')));
 expect(hook.result.current.flatMode).toBe(false);
});
it('prefers the latest scoped cache for normal remounts and exact history state only for traversal',()=>{
 const props=input();props.cache.views.set('scope',cached());
 history.replaceState({pfHierarchy:{scope:'scope',entry:{...cached(),selection:[]}}},'','/');
 const normal=renderHook(()=>useHierarchyNavigation(props));
 expect(props.onSelect).toHaveBeenCalledWith('a',false);normal.unmount();props.onSelect.mockClear();
 renderHook(()=>useHierarchyNavigation({...props,historyTraversal:true}));
 expect(props.onSelect).toHaveBeenCalledWith(null);expect(props.onSelect).not.toHaveBeenCalledWith('a',false);
});
it('publishes a restored entry only after controlled selection and viewport have reached its target',()=>{
 const props=input(),onPresentation=vi.fn();props.cache.views.set('scope',cached());
 const hook=renderHook(({selectedIds,viewport})=>useHierarchyNavigation({...props,selectedIds,viewport,onPresentation}),{initialProps:{selectedIds:[] as string[],viewport:props.viewport}});
 expect(onPresentation).not.toHaveBeenCalled();
 hook.rerender({selectedIds:['a'],viewport:cached().viewport});
 expect(onPresentation).toHaveBeenLastCalledWith({scope:'scope',entry:expect.objectContaining({selection:['a'],viewport:cached().viewport})});
});
it('defers local H navigation until its caller accepts the transition and ignores a late acceptance after unmount',()=>{
 const props=input();let accept:(()=>void)|undefined;
 const onTransition=vi.fn((commit:()=>void)=>{accept=commit;}),onHistory=vi.fn();
 const hook=renderHook(()=>useHierarchyNavigation({...props,onTransition,onHistory}));
 act(()=>hook.result.current.navigate({kind:'container',containerId:'p'}));
 expect(hook.result.current.focus).toEqual({kind:'sheet'});expect(onHistory).not.toHaveBeenCalled();
 act(()=>accept?.());expect(hook.result.current.focus).toEqual({kind:'container',containerId:'p'});
 act(()=>hook.result.current.navigate({kind:'sheet'}));const before=onHistory.mock.calls.length;hook.unmount();
 act(()=>accept?.());expect(onHistory).toHaveBeenCalledTimes(before);
});
it('announces fallback when a restored entry points at a deleted descendant',()=>{
 const props=input();const hook=renderHook(()=>useHierarchyNavigation(props));
 const state={pfHierarchy:{scope:'scope',entry:{...cached(),focus:{kind:'container',containerId:'gone'},ancestors:['p','gone']}}};
 history.replaceState(state,'','/');act(()=>window.dispatchEvent(new PopStateEvent('popstate',{state}))); 
 expect(hook.result.current.focus).toEqual({kind:'container',containerId:'p'});
 expect(hook.result.current.announcement).toMatch(/ближайший сохранившийся уровень/);
});
