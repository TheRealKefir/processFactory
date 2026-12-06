import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import { addElement, duplicateSelection, preparePhysicalDelete, applyPhysicalDelete } from './model';
import { buildHierarchyView, hierarchyPath, recoverHierarchyFocus } from './hierarchyModel';

export function hierarchyFixture() {
  const sheet = createEmptySheet('sheet');
  sheet.nodes = []; sheet.edges = [];
  addElement(sheet, 'group', 'a', undefined, 100, 100);
  addElement(sheet, 'group', 'b', undefined, 100, 100);
  addElement(sheet, 'step', 'a1', 'a'); addElement(sheet, 'step', 'b1', 'b');
  addElement(sheet, 'warehouse', 'w');
  sheet.edges = ['e1', 'e2'].map(id => ({ id, from: 'w', to: 'a', method: 'Вручную', timeValue: 2, timeUnit: 'сек', batchSize: 1, bufferCapacity: null, costRub: 0 }));
  sheet.hierarchy = { containers: [{ id: 'p', title: 'Процесс', parentContainerId: null, memberEntityIds: ['a'] }] };
  return sheet;
}

describe('hierarchy editor adapter', () => {
  it('routes parallel original flows to distinct ports without editing canonical geometry', () => {
    const sheet = hierarchyFixture(), before = structuredClone(sheet);
    const view = buildHierarchyView(sheet, { kind: 'sheet' });
    expect(view.objects.map(o => o.id).sort()).toEqual(['b', 'p', 'w']);
    expect(view.links.map(l => l.edge.id)).toEqual(['e1', 'e2']);
    expect(view.ports).toHaveLength(2);
    expect(new Set(view.ports.map(p => p.y)).size).toBe(2);
    expect(sheet).toEqual(before);
  });
  it('shows only own steps and unbound boundary flows in group focus', () => {
    const view = buildHierarchyView(hierarchyFixture(), { kind: 'group', groupId: 'a' });
    expect(view.objects.map(o => o.id)).toEqual(['a1']);
    expect(view.links).toEqual([]);
    expect(view.flows.map(f => f.edge.id)).toEqual(['e1', 'e2']);
    expect(view.flows.every(f => f.binding === 'Действие-получатель/отправитель не задано')).toBe(true);
  });
  it('keeps surviving focus after reparent and falls back only after removal', () => {
    const sheet = hierarchyFixture();
    expect(hierarchyPath(sheet, { kind: 'group', groupId: 'a' }).map(p => p.id)).toEqual(['sheet', 'p', 'a']);
    expect(recoverHierarchyFocus(sheet, { kind: 'group', groupId: 'a' }, ['p']).focus).toEqual({ kind: 'group', groupId: 'a' });
    sheet.groups = [];
    expect(recoverHierarchyFocus(sheet, { kind: 'group', groupId: 'a' }, ['p']).focus).toEqual({ kind: 'container', containerId: 'p' });
  });
  it('copies group membership and deletes the whole physical candidate only with exact cascade consent', () => {
    const sheet = hierarchyFixture();
    duplicateSelection(sheet, 'a', 'copy');
    expect(sheet.hierarchy!.containers[0]!.memberEntityIds).toEqual(['a', 'copy']);
    const before = structuredClone(sheet), preview = preparePhysicalDelete(sheet, ['a', 'copy']);
    expect(preview.dissolveIds).toEqual(['p']);
    expect(preview.deletedIds).toEqual(expect.arrayContaining(['a', 'a1', 'copy', 'e1', 'e2']));
    expect(() => applyPhysicalDelete(sheet, ['a', 'copy'], [])).toThrow();
    expect(sheet).toEqual(before);
    applyPhysicalDelete(sheet, ['a', 'copy'], ['p']);
    expect(sheet.hierarchy).toBeUndefined();
    expect(sheet.groups.map(g => g.id)).toEqual(['b']);
  });
});

describe('hierarchy adapter boundary regressions',()=>{
 it('distinguishes an internal child cut from exiting the current focus and uses effective fallback labels',()=>{
  const sheet=hierarchyFixture();sheet.hierarchy!.containers[0]!.memberEntityIds=['b'];sheet.hierarchy!.containers.push({id:'child',title:'Дочерний',parentContainerId:'p',memberEntityIds:['a']});
  sheet.edges.push({...sheet.edges[0]!,id:'inside',from:'a',to:'b'});
  const view=buildHierarchyView(sheet,{kind:'container',containerId:'p'});
  expect(view.flows.find(f=>f.edge.id==='inside')!.direction).toBe('На уровне');
  const fallback=buildHierarchyView(sheet,{kind:'group',groupId:'missing'});
  expect(fallback.projection.focus).toEqual({kind:'sheet'});
  expect(fallback.flows.every(f=>f.binding!=='Действие-получатель/отправитель не задано')).toBe(true);
 });
 it.each([[],['missing'],['a','missing'],['a','a']].map(ids=>({ids})))('rejects absent, empty and repeated physical targets without mutation: $ids',({ids})=>{
  const sheet=hierarchyFixture(),before=structuredClone(sheet);
  expect(()=>preparePhysicalDelete(sheet,ids)).toThrow();expect(sheet).toEqual(before);
 });
 it.each(['missing','p'])('rejects copying unavailable or virtual target %s before any mutation',id=>{
  const sheet=hierarchyFixture(),before=structuredClone(sheet);expect(()=>duplicateSelection(sheet,id,'copy')).toThrow();expect(sheet).toEqual(before);
 });
 it('accepts exact unique consent regardless of order and preserves nonempty ancestors',()=>{
  const sheet=hierarchyFixture();sheet.hierarchy!.containers[0]!.parentContainerId='outer';sheet.hierarchy!.containers.push({id:'outer',title:'Внешний',parentContainerId:null,memberEntityIds:[]});
  expect(preparePhysicalDelete(sheet,['a']).dissolveIds).toEqual(['p','outer']);
  for(const consent of [['p'],['p','outer','extra'],['p','p']]){const copy=structuredClone(sheet);expect(()=>applyPhysicalDelete(copy,['a'],consent)).toThrow();expect(copy).toEqual(sheet);}
  const reversed=structuredClone(sheet);applyPhysicalDelete(reversed,['a'],['outer','p']);expect(reversed.hierarchy).toBeUndefined();
  sheet.hierarchy!.containers[1]!.memberEntityIds=['b'];
  expect(preparePhysicalDelete(sheet,['a']).dissolveIds).toEqual(['p']);
  applyPhysicalDelete(sheet,['a'],['p']);expect(sheet.hierarchy!.containers.map(c=>c.id)).toEqual(['outer']);
 });
});
