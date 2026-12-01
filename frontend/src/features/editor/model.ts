import type { NodeKind, ProcessSheet } from '../../types/domain';
export type ElementKind = NodeKind | 'group' | 'sticky' | 'text';
export const labels: Record<ElementKind,string>={warehouse:'Склад',output:'Выпуск / Клиент',workstation:'Рабочее место',machine:'Станок',assembly:'Сборка',otk:'Контроль ОТК',operation:'Операция',step:'Шаг',ref:'Ссылка на лист',group:'Группа (Стол)',sticky:'Стикер',text:'Текст'};
function nextStepNumber(sheet: ProcessSheet, groupId: string | undefined): number {
 return Math.max(0, ...sheet.nodes.filter(node=>node.stationGroupId===groupId&&Number.isFinite(node.stepNo)).map(node=>node.stepNo!))+1;
}
function copyTitle(title: string): string {
 const suffix=' (копия)';
 return Array.from(title).slice(0,200-Array.from(suffix).length).join('')+suffix;
}
export function addElement(s:ProcessSheet,kind:ElementKind,id:string,groupId?:string,x=100+s.nodes.length*40,y=100):string {
 x=Math.round(x/20)*20; y=Math.round(y/20)*20;
 if(kind==='group') s.groups.push({id,code:`РМ ${s.groups.length+1}`,title:'Новый стол',kind:'workstation',x,y,w:240,h:180,staff:1,executionMode:'serial',tableCostRub:0,equipmentCostRub:0,areaSqm:0,locked:false});
 else if(kind==='sticky'||kind==='text') s.stickies.push({id,x,y,text:kind==='text'?'Текст':'Заметка'});
 else {if(kind==='step'&&!s.groups.some(g=>g.id===groupId)) throw new Error('Сначала выберите стол для нового шага.'); s.nodes.push({id,kind,title:labels[kind],x,y,timeValue:kind==='warehouse'||kind==='output'||kind==='ref'?0:null,timeUnit:kind==='warehouse'||kind==='output'||kind==='ref'?'сек':null,staff:kind==='warehouse'||kind==='output'||kind==='ref'?0:1,overheadRub:0,locked:false,...(kind==='step'?{stationGroupId:groupId,stepNo:nextStepNumber(s,groupId)}:{}),...(kind==='ref'?{refSheetId:''}:{})});} return id;
}
export function deleteElement(s:ProcessSheet,id:string):void {const ids=new Set([id,...s.nodes.filter(n=>n.stationGroupId===id).map(n=>n.id)]);s.groups=s.groups.filter(g=>!ids.has(g.id));s.nodes=s.nodes.filter(n=>!ids.has(n.id)).map(n=>({...n,...(n.dependsOnStepIds?{dependsOnStepIds:n.dependsOnStepIds.filter(dep=>!ids.has(dep))}:{})}));s.edges=s.edges.filter(e=>!ids.has(e.id)&&!ids.has(e.from)&&!ids.has(e.to));s.stickies=s.stickies.filter(n=>!ids.has(n.id));}
export function connectElements(s:ProcessSheet,from:string,to:string,id:string):void {if(from===to)throw new Error('Узел нельзя соединить с самим собой.');if(s.edges.some(e=>e.from===from&&e.to===to))throw new Error('Такая связь уже существует.');s.edges.push({id,from,to,method:'Вручную',timeValue:2,timeUnit:'сек',batchSize:1,bufferCapacity:null,costRub:0});}
export function duplicateSelection(s:ProcessSheet,id:string,nextId:string):string {const g=s.groups.find(g=>g.id===id),n=s.nodes.find(n=>n.id===id),note=s.stickies.find(n=>n.id===id);if(g){s.groups.push({...g,id:nextId,title:copyTitle(g.title),x:g.x+40,y:g.y+40});const children=s.nodes.filter(n=>n.stationGroupId===id);const ids=new Map(children.map(n=>[n.id,crypto.randomUUID()]));s.nodes.push(...children.map(n=>({...structuredClone(n),id:ids.get(n.id)!,stationGroupId:nextId,x:n.x+40,y:n.y+40,...(n.dependsOnStepIds?{dependsOnStepIds:n.dependsOnStepIds.map(dep=>ids.get(dep)??dep)}:{})})));}else if(n)s.nodes.push({...structuredClone(n),id:nextId,title:copyTitle(n.title),x:n.x+40,y:n.y+40,...(n.kind==='step'?{stepNo:nextStepNumber(s,n.stationGroupId),dependsOnStepIds:undefined}:{})});else if(note)s.stickies.push({...note,id:nextId,x:note.x+40,y:note.y+40});return nextId;}
