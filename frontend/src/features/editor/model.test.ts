import { describe, it, expect } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import { addElement, deleteElement, connectElements, duplicateSelection } from './model';
describe('editor graph mutations', () => {
 it('removes connected edges and grouped steps atomically', () => { const s=createEmptySheet('a'); const g=addElement(s,'group','g'); addElement(s,'step','child',g); addElement(s,'operation','op'); connectElements(s,'g','op','extra'); deleteElement(s,'g'); expect(s.groups).toHaveLength(0); expect(s.nodes.some(n=>n.id==='child')).toBe(false); expect(s.edges.some(e=>e.id==='extra')).toBe(false); });
 it('adds real nodes without inventing finite stock or unknown time', () => { const s=createEmptySheet('a'); addElement(s,'warehouse','w'); expect(s.nodes.find(n=>n.id==='w')?.stockQty).toBeUndefined(); addElement(s,'machine','m'); expect(s.nodes.find(n=>n.id==='m')?.timeValue).toBeNull(); });
 it('copies groups with new child IDs and preserves existing nodes', () => { const s=createEmptySheet('a'); addElement(s,'group','g'); addElement(s,'step','st','g'); const originalNodes=structuredClone(s.nodes); duplicateSelection(s,'g','copy'); expect(s.groups.map(g=>g.id)).toEqual(['g','copy']); const child=s.nodes.find(n=>n.stationGroupId==='copy'); expect(child).toBeDefined(); expect(child?.id).not.toBe('st'); expect(s.nodes.slice(0,originalNodes.length)).toEqual(originalNodes); });
 it('uses fresh UUID child IDs on repeated group copies and remaps only internal dependencies', () => {
  const sheet=createEmptySheet('a');
  const sourceGroupId='11111111-1111-4111-8111-111111111111';
  const firstChildId='22222222-2222-4222-8222-222222222222';
  const secondChildId='33333333-3333-4333-8333-333333333333';
  const firstCopyId='44444444-4444-4444-8444-444444444444';
  const secondCopyId='55555555-5555-4555-8555-555555555555';
  const externalDependencyId=sheet.nodes[1]!.id;
  addElement(sheet,'group',sourceGroupId);
  addElement(sheet,'step',firstChildId,sourceGroupId);
  addElement(sheet,'step',secondChildId,sourceGroupId);
  const firstChild=sheet.nodes.find(node=>node.id===firstChildId)!;
  const secondChild=sheet.nodes.find(node=>node.id===secondChildId)!;
  firstChild.dependsOnStepIds=[externalDependencyId];
  secondChild.dependsOnStepIds=[firstChildId,externalDependencyId];
  const originalChildren=structuredClone([firstChild,secondChild]);

  duplicateSelection(sheet,sourceGroupId,firstCopyId);
  duplicateSelection(sheet,firstCopyId,secondCopyId);

  for(const groupId of [firstCopyId,secondCopyId]) {
   const children=sheet.nodes.filter(node=>node.stationGroupId===groupId);
   expect(children).toHaveLength(2);
   for(const child of children) {
    expect(child.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(child.id.length).toBeLessThanOrEqual(64);
   }
   expect(children[0]!.dependsOnStepIds).toEqual([externalDependencyId]);
   expect(children[1]!.dependsOnStepIds).toEqual([children[0]!.id,externalDependencyId]);
  }
  expect(new Set(sheet.nodes.map(node=>node.id)).size).toBe(sheet.nodes.length);
  expect(sheet.nodes.filter(node=>node.stationGroupId===sourceGroupId)).toEqual(originalChildren);
 });
 it.each(['group','workstation','step'] as const)('bounds a copied %s title and keeps the suffix on repeated copies', kind=>{
  const sheet=createEmptySheet('a');
  addElement(sheet,'group','parent');
  addElement(sheet,kind,'original','parent');
  const original=[...sheet.groups,...sheet.nodes].find(entity=>entity.id==='original')!;
  original.title='Я'.repeat(200);

  duplicateSelection(sheet,'original','first-copy');
  duplicateSelection(sheet,'first-copy','second-copy');

  for(const id of ['first-copy','second-copy']) {
   const copy=[...sheet.groups,...sheet.nodes].find(entity=>entity.id===id)!;
   expect(Array.from(copy.title)).toHaveLength(200);
   expect(copy.title).toBe('Я'.repeat(192)+' (копия)');
  }
  expect(original.title).toBe('Я'.repeat(200));
 });
 it.each(['add','copy'] as const)('assigns the next group-local step number after a gap when using %s', action=>{
  const sheet=createEmptySheet('a');
  addElement(sheet,'group','g');
  addElement(sheet,'group','other');
  addElement(sheet,'step','one','g');
  addElement(sheet,'step','two','g');
  addElement(sheet,'step','three','g');
  addElement(sheet,'step','other-step','other');
  sheet.nodes.find(node=>node.id==='other-step')!.stepNo=100;
  deleteElement(sheet,'two');

  if(action==='add')addElement(sheet,'step','four','g');
  else duplicateSelection(sheet,'one','four');

  expect(sheet.nodes.find(node=>node.id==='four')?.stepNo).toBe(4);
  expect(sheet.nodes.filter(node=>node.stationGroupId==='g').map(node=>node.stepNo)).toEqual([1,3,4]);
 });
 it('preserves numbering gaps in a copied group and appends after its maximum', ()=>{
  const sheet=createEmptySheet('a');
  addElement(sheet,'group','g');
  addElement(sheet,'step','one','g');
  addElement(sheet,'step','two','g');
  addElement(sheet,'step','three','g');
  deleteElement(sheet,'two');

  duplicateSelection(sheet,'g','copy');
  addElement(sheet,'step','four','copy');
  duplicateSelection(sheet,'four','five');

  expect(sheet.nodes.filter(node=>node.stationGroupId==='copy').map(node=>node.stepNo)).toEqual([1,3,4,5]);
 });
 it('rejects self-edges and duplicate links', () => { const s=createEmptySheet('a'); expect(()=>connectElements(s,'x','x','e')).toThrow(); expect(()=>connectElements(s,s.edges[0]!.from,s.edges[0]!.to,'e')).toThrow(); });
 it.each(['missing', 'edge', 'step', 'ref', 'sticky'] as const)('rejects a %s as a material-flow endpoint', kind => {
  const sheet = createEmptySheet('a');
  addElement(sheet, 'group', 'station');
  const endpoint = kind === 'missing' ? 'missing'
   : kind === 'edge' ? sheet.edges[0]!.id
   : kind === 'step' ? addElement(sheet, 'step', 'step', 'station')
   : kind === 'ref' ? addElement(sheet, 'ref', 'ref')
   : (sheet.stickies.push({ id: 'sticky', x: 0, y: 0, text: 'note' }), 'sticky');
  expect(() => connectElements(sheet, 'station', endpoint, 'new-edge')).toThrow();
  expect(sheet.edges.some(edge => edge.id === 'new-edge')).toBe(false);
 });
 it('rejects a connection ID that collides with an existing node', () => {
  const sheet = createEmptySheet('a');
  expect(() => connectElements(sheet, sheet.nodes[0]!.id, sheet.nodes[1]!.id, sheet.nodes[2]!.id)).toThrow();
 });
});
