import { validateHierarchy } from '../../hierarchy/validation';
import type { NodeKind, ProcessSheet, TransportMethod } from '../../types/domain';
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
 else if(kind==='sticky'||kind==='text') s.stickies.push({id,x,y,title:kind==='text'?'Текст':'Заметка',text:''});
 else {if(kind==='step'&&!s.groups.some(g=>g.id===groupId)) throw new Error('Сначала выберите стол для нового шага.'); s.nodes.push({id,kind,title:labels[kind],x,y,timeValue:kind==='warehouse'||kind==='output'||kind==='ref'?0:null,timeUnit:kind==='warehouse'||kind==='output'||kind==='ref'?'сек':null,staff:kind==='warehouse'||kind==='output'||kind==='ref'?0:1,overheadRub:0,locked:false,...(kind==='step'?{stationGroupId:groupId,stepNo:nextStepNumber(s,groupId)}:{}),...(kind==='ref'?{refSheetId:''}:{})});} return id;
}
function deletePhysicalElement(s:ProcessSheet,id:string):void {const ids=new Set([id,...s.nodes.filter(n=>n.stationGroupId===id).map(n=>n.id)]);s.groups=s.groups.filter(g=>!ids.has(g.id));s.nodes=s.nodes.filter(n=>!ids.has(n.id)).map(n=>({...n,...(n.dependsOnStepIds?{dependsOnStepIds:n.dependsOnStepIds.filter(dep=>!ids.has(dep))}:{})}));s.edges=s.edges.filter(e=>!ids.has(e.id)&&!ids.has(e.from)&&!ids.has(e.to));s.stickies=s.stickies.filter(n=>!ids.has(n.id));}
export function connectElements(s:ProcessSheet,from:string,to:string,id:string,method:TransportMethod='Вручную'):void {
 const isEndpoint=(endpoint:string)=>s.groups.some(group=>group.id===endpoint)||s.nodes.some(node=>node.id===endpoint&&node.kind!=='step'&&node.kind!=='ref');
 if(!isEndpoint(from)||!isEndpoint(to))throw new Error('Выберите существующие производственные объекты для связи.');
 if(from===to)throw new Error('Узел нельзя соединить с самим собой.');
 if(s.edges.some(edge=>edge.from===from&&edge.to===to))throw new Error('Такая связь уже существует.');
 if([...s.groups,...s.nodes,...s.edges,...s.stickies,...(s.hierarchy?.containers??[])].some(item=>item.id===id))throw new Error('Идентификатор связи уже занят.');
 s.edges.push({id,from,to,method,timeValue:2,timeUnit:'сек',batchSize:1,bufferCapacity:null,costRub:0});
}
export function duplicateSelection(s:ProcessSheet,id:string,nextId:string):string {const g=s.groups.find(g=>g.id===id),n=s.nodes.find(n=>n.id===id),note=s.stickies.find(n=>n.id===id);if(!g&&!n&&!note)throw new Error('Объект недоступен для копирования.');if([...s.groups,...s.nodes,...s.edges,...s.stickies,...(s.hierarchy?.containers??[])].some(item=>item.id===nextId))throw new Error('Идентификатор копии уже занят.');if(g){s.groups.push({...g,id:nextId,title:copyTitle(g.title),x:g.x+40,y:g.y+40});const children=s.nodes.filter(n=>n.stationGroupId===id);const ids=new Map(children.map(n=>[n.id,crypto.randomUUID()]));s.nodes.push(...children.map(n=>({...structuredClone(n),id:ids.get(n.id)!,stationGroupId:nextId,x:n.x+40,y:n.y+40,...(n.dependsOnStepIds?{dependsOnStepIds:n.dependsOnStepIds.map(dep=>ids.get(dep)??dep)}:{})})));}else if(n)s.nodes.push({...structuredClone(n),id:nextId,title:copyTitle(n.title),x:n.x+40,y:n.y+40,...(n.kind==='step'?{stepNo:nextStepNumber(s,n.stationGroupId),dependsOnStepIds:undefined}:{})});else if(note)s.stickies.push({...note,id:nextId,x:note.x+40,y:note.y+40});if(g||(n&&n.kind!=='step')){const owner=s.hierarchy?.containers.find(c=>c.memberEntityIds.includes(id));if(owner)owner.memberEntityIds.push(nextId);}return nextId;}

/** Preview the complete physical deletion and membership cleanup without touching the sheet. */
export function preparePhysicalDelete(sheet: ProcessSheet, ids: readonly string[]) {
 const validation=validateHierarchy(sheet);if(!validation.isValid)throw new Error('Некорректная иерархия: доступен только просмотр.');
 const known=new Set([...sheet.groups,...sheet.nodes,...sheet.edges,...sheet.stickies].map(n=>n.id));
 if(!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!known.has(id)))throw new Error('Выберите существующие производственные объекты без повторений.');
 if(ids.some(id=>sheet.hierarchy?.containers.some(c=>c.id===id)))throw new Error('Контейнер можно только расформировать.');
 const candidate=structuredClone(sheet), before=new Set([...sheet.groups,...sheet.nodes,...sheet.edges,...sheet.stickies].map(n=>n.id));
 ids.forEach(id=>deletePhysicalElement(candidate,id));
 const remaining=new Set([...candidate.groups,...candidate.nodes,...candidate.edges,...candidate.stickies].map(n=>n.id));
 const deletedIds=[...before].filter(id=>!remaining.has(id));
 const original=sheet.hierarchy?.containers??[];
 const depth=(id:string):number=>{const parent=original.find(c=>c.id===id)?.parentContainerId;return parent?depth(parent)+1:0;};
 const dissolveIds:string[]=[];
 if(candidate.hierarchy){
  candidate.hierarchy.containers.forEach(c=>{c.memberEntityIds=c.memberEntityIds.filter(id=>remaining.has(id));});
  while(true){const empty=candidate.hierarchy.containers.filter(c=>!c.memberEntityIds.length&&!candidate.hierarchy!.containers.some(child=>child.parentContainerId===c.id));if(!empty.length)break;const removed=new Set(empty.map(c=>c.id));dissolveIds.push(...removed);candidate.hierarchy.containers=candidate.hierarchy.containers.filter(c=>!removed.has(c.id));}
  if(!candidate.hierarchy.containers.length)delete candidate.hierarchy;
 }
 dissolveIds.sort((a,b)=>depth(b)-depth(a)||(a<b?-1:a>b?1:0));
 return {candidate,deletedIds,dissolveIds};
}
/** Apply deletion and cleanup atomically; cascading wrappers require the exact previewed consent. */
export function applyPhysicalDelete(sheet:ProcessSheet,ids:readonly string[],confirmed:readonly string[]=[]):void{
 const plan=preparePhysicalDelete(sheet,ids);
 if(confirmed.length!==plan.dissolveIds.length||new Set(confirmed).size!==confirmed.length||confirmed.some(id=>!plan.dissolveIds.includes(id)))throw new Error('Подтвердите точный список расформирования.');
 Object.assign(sheet,plan.candidate);if(!plan.candidate.hierarchy)delete sheet.hierarchy;
}
export function deleteElement(sheet:ProcessSheet,id:string):void{applyPhysicalDelete(sheet,[id]);}
