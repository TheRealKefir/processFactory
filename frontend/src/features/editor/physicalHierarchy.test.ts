import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { openRepository } from '../../storage/indexedDb';
import { createProjectStore } from '../../store/useProjectStore';
import { createEmptyProject } from '../../data/defaultConfigs';
import { hierarchyFixture } from './hierarchyFixture.testUtils';
import { applyPhysicalDelete, duplicateSelection, preparePhysicalDelete } from './model';

it('commits physical cleanup as one scoped revision/undo/outbox and rejects stale or unconfirmed candidates',async()=>{
 const owner='user:team:user' as const,repository=await openRepository(`h4-physical-${crypto.randomUUID()}`);
 try{
  const store=createProjectStore({repository});await store.getState().initialize(owner);
  const project=createEmptyProject('p','team');project.sheets=[hierarchyFixture()];project.activeSheetId='sheet';await store.getState().openProject(project);
  const initial=store.getState().captureSheetEdit('p','sheet'),before=await repository.loadOwner(owner);
  const preview=preparePhysicalDelete(project.sheets[0]!,['a']);expect(preview.dissolveIds).toEqual(['p']);
  await expect(store.getState().editSheet('p','sheet',s=>applyPhysicalDelete(s,['a']),initial)).rejects.toThrow(/Подтвердите/);
  expect(await repository.loadOwner(owner)).toEqual(before);expect(store.getState().historyBySheetId).toEqual({});
  await store.getState().applyHierarchyCommand(initial,{kind:'rename',containerId:'p',title:'Другая вкладка'});
  const changed=await repository.loadOwner(owner);
  await expect(store.getState().editSheet('p','sheet',s=>applyPhysicalDelete(s,['a'],['p']),initial)).rejects.toMatchObject({code:'STALE_SHEET_EDIT'});
  expect(await repository.loadOwner(owner)).toEqual(changed);
  const scope=store.getState().captureSheetEdit('p','sheet'),original=structuredClone(store.getState().projects.p!.sheets[0]!);
  await store.getState().editSheet('p','sheet',s=>applyPhysicalDelete(s,['a'],['p']),scope);
  const applied=store.getState().projects.p!;
  expect(applied.syncMetadata!.localRevision).toBe(scope.localRevision+1);
  expect(store.getState().outbox).toMatchObject([{localRevision:scope.localRevision+1}]);
  expect(store.getState().outbox).toHaveLength(1);
  expect(Object.values(store.getState().historyBySheetId)[0]!.undo.at(-1)).toEqual(original);
  expect(applied.sheets[0]!.hierarchy).toBeUndefined();expect(applied.sheets[0]!.groups.map(g=>g.id)).toEqual(['b']);
  await store.getState().undo('p','sheet');expect(store.getState().projects.p!.sheets[0]).toEqual(original);
  const copyScope=store.getState().captureSheetEdit('p','sheet');
  await store.getState().editSheet('p','sheet',s=>{duplicateSelection(s,'a','copy');},copyScope);
  const copied=store.getState().projects.p!.sheets[0]!;
  expect(copied.hierarchy!.containers[0]!.memberEntityIds).toEqual(['a','copy']);
  expect(copied.nodes.filter(n=>n.stationGroupId==='copy')).toHaveLength(1);
 }finally{repository.close();}
});
