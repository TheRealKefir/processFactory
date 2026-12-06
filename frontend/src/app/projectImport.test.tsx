// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import {afterEach,beforeAll,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {App} from '../App';
import {createClientStores} from '../store/clientStores';
import {createEmptyProject,createEmptySheet} from '../data/defaultConfigs';
import {hierarchyFixture} from '../features/editor/hierarchyFixture.testUtils';
import type {ClientStores} from './types';
import type {ProjectDocument} from '../types/domain';
const opened:ClientStores[]=[];
beforeAll(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true;};HTMLDialogElement.prototype.close=function(){this.open=false;};});
afterEach(()=>{cleanup();opened.splice(0).forEach(store=>store.close());history.replaceState(null,'','/');vi.restoreAllMocks();});
async function setup(){
 const stores=await createClientStores({databaseName:`import-boundary-${crypto.randomUUID()}`});opened.push(stores);
 await stores.useAuthStore.getState().enterGuest();await waitFor(()=>expect(stores.useProjectStore.getState().loading).toBe(false));
 const project=createEmptyProject('current','guest');await stores.useProjectStore.getState().openProject(project);
 await stores.useProjectStore.getState().editSheet(project.id,project.activeSheetId,s=>{s.name='Рабочий лист';});
 history.replaceState({pfNavigationIndex:2,preserved:'entry'},'',`/#project=current&sheet=${project.activeSheetId}&view=editor`);
 render(<App stores={stores}/>);await screen.findByRole('region',{name:'Холст процесса'},{timeout:10000});
 return{stores,route:location.hash,before:await stores.repository.loadOwner('guest'),undo:structuredClone(stores.useProjectStore.getState().historyBySheetId)};
}
function incoming(){const project=createEmptyProject('incoming','guest');project.sheets=[hierarchyFixture()];project.activeSheetId='sheet';return project;}
function send(project:ProjectDocument,pretty=false){const text=JSON.stringify(project,null,pretty?2:undefined),file=new File([text],'project.json',{type:'application/json'});Object.defineProperty(file,'text',{value:async()=>text});fireEvent.change(screen.getByLabelText('Импорт JSON'),{target:{files:[file]}});return file;}
const invalidCases={
 malformed:(p:ProjectDocument)=>{Object.assign(p.sheets[0]!,{hierarchy:{containers:'not-an-array'}});},
 duplicate:(p:ProjectDocument)=>{p.sheets[0]!.hierarchy!.containers.push(structuredClone(p.sheets[0]!.hierarchy!.containers[0]!));},
 cycle:(p:ProjectDocument)=>{p.sheets[0]!.hierarchy!.containers[0]!.parentContainerId='p';},
 depth:(p:ProjectDocument)=>{p.sheets[0]!.hierarchy!.containers=Array.from({length:33},(_,i)=>({id:`p${i}`,title:`Процесс ${i}`,parentContainerId:i?`p${i-1}`:null,memberEntityIds:i===32?['a']:[]}));},
 invalidOtherSheet:(p:ProjectDocument)=>{p.sheets.push({...createEmptySheet('other'),hierarchy:{containers:[]}});},
 canonicalSize:(p:ProjectDocument)=>{p.sheets[0]!.stickies.push({id:'large-note',x:0,y:0,text:'я'.repeat(1_000_000)});},
};
it.each(Object.entries(invalidCases))('rejects %s before replacing active document, route or durable data',async(_name,change)=>{
 const {stores,route,before,undo}=await setup(),doc=incoming();change(doc);send(doc);
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toMatch(/иерархи|JSON|2 000 000/i));
 expect(stores.useProjectStore.getState().activeProjectId).toBe('current');expect(location.hash).toBe(route);expect(history.state.preserved).toBe('entry');
 expect(await stores.repository.loadOwner('guest')).toEqual(before);expect(stores.useProjectStore.getState().historyBySheetId).toEqual(undo);
});
it('imports a valid legacy document with unfinished numeric data without inferring hierarchy or zero',async()=>{
 const {stores}=await setup(),doc=createEmptyProject('legacy','guest');doc.schemaVersion=2;doc.sheets.forEach(sheet=>{sheet.schemaVersion=2;delete sheet.hierarchy;delete sheet.nodes[0]!.stockQty;sheet.nodes[1]!.timeValue=null;});send(doc,true);
 await waitFor(()=>expect(stores.useProjectStore.getState().activeProjectId).not.toBe('current'));
 const project=stores.useProjectStore.getState().projects[stores.useProjectStore.getState().activeProjectId!]!;
 expect(project.sheets[0]!.hierarchy).toBeUndefined();expect(project.sheets[0]!.nodes[0]!.stockQty).toBeUndefined();expect(project.sheets[0]!.nodes[1]!.timeValue).toBeNull();
 await act(()=>stores.useProjectStore.getState().waitForIdle());expect((await stores.repository.loadOwner('guest')).projects).toHaveLength(2);
});
function delayedFile(){let finish!:(text:string)=>void;const pending=new Promise<string>(resolve=>{finish=resolve;}),file=new File(['{}'],'delayed.json',{type:'application/json'});Object.defineProperty(file,'text',{value:()=>pending});fireEvent.change(screen.getByLabelText('Импорт JSON'),{target:{files:[file]}});return{finish,pending};}
it.each(['owner-ABA','same-owner-generation','project'] as const)('does not persist a delayed import after %s changes its captured context',async(change)=>{
 const {stores}=await setup(),held=delayedFile();
 if(change==='project'){
  const other=createEmptyProject('other','guest');await act(async()=>{await stores.useProjectStore.getState().openProject(other);history.pushState({pfNavigationIndex:3},'','/#project=other&sheet=sheet_1&view=editor');window.dispatchEvent(new PopStateEvent('popstate'));});
 }else{
  await act(async()=>{if(change==='owner-ABA'){stores.useAuthStore.setState({ownerKey:'user:other:other'});await stores.useProjectStore.getState().initialize('user:other:other');stores.useAuthStore.setState({ownerKey:'guest'});}await stores.useProjectStore.getState().initialize('guest');});
 }
 const before=await stores.repository.loadOwner('guest'),route=location.hash,active=stores.useProjectStore.getState().activeProjectId;
 await act(async()=>{held.finish(JSON.stringify(incoming()));await held.pending;await stores.useProjectStore.getState().waitForIdle();});
 expect(await stores.repository.loadOwner('guest')).toEqual(before);expect(stores.useProjectStore.getState().activeProjectId).toBe(active);expect(location.hash).toBe(route);
});
it('does not navigate a newer project when a real imported store mutation finishes late',async()=>{
 const {stores}=await setup();let persisted!:()=>void,release!:()=>void;
 const reached=new Promise<void>(resolve=>{persisted=resolve;}),held=new Promise<void>(resolve=>{release=resolve;}),open=stores.useProjectStore.getState().openProject;
 stores.useProjectStore.setState({openProject:async doc=>{await open(doc);if(doc.id!=='other'){persisted();await held;}}});
 send(incoming());await act(async()=>{await reached;});
 const other=createEmptyProject('other','guest');await act(async()=>{await open(other);history.pushState({pfNavigationIndex:3},'','/#project=other&sheet=sheet_1&view=editor');window.dispatchEvent(new PopStateEvent('popstate'));});
 const before=await stores.repository.loadOwner('guest'),route=location.hash;
 await act(async()=>{release();await held;});
 expect(location.hash).toBe(route);expect(stores.useProjectStore.getState().activeProjectId).toBe('other');expect(await stores.repository.loadOwner('guest')).toEqual(before);
});
it('does not open a late team API import response in a different project',async()=>{
 const stores=await createClientStores({databaseName:`team-import-${crypto.randomUUID()}`});opened.push(stores);
 const owner='user:team:user';stores.useAuthStore.setState({status:'authenticated',ownerKey:owner,user:{id:'user',team_id:'team',team_code:'team',team_title:'Команда',login:'analyst',role:'analyst'}});
 await stores.useProjectStore.getState().initialize(owner);const current=createEmptyProject('current','team');await stores.useProjectStore.getState().openProject(current);
 history.replaceState({pfNavigationIndex:0},'','/#project=current&sheet=sheet_1&view=editor');
 let started!:()=>void,release!:()=>void;const reached=new Promise<void>(resolve=>{started=resolve;}),held=new Promise<void>(resolve=>{release=resolve;});
 vi.spyOn(stores.api,'createProject').mockImplementation(async(_name,doc)=>{started();await held;return{...doc!,id:'server-imported'};});
 render(<App stores={stores}/>);await screen.findByRole('region',{name:'Холст процесса'},{timeout:10000});
 const doc=createEmptyProject('incoming','team');send(doc);await act(async()=>{await reached;});
 const other=createEmptyProject('other','team');await act(async()=>{await stores.useProjectStore.getState().openProject(other);history.pushState({pfNavigationIndex:1},'','/#project=other&sheet=sheet_1&view=editor');window.dispatchEvent(new PopStateEvent('popstate'));});
 const before=await stores.repository.loadOwner(owner),route=location.hash;
 await act(async()=>{release();await held;await stores.useProjectStore.getState().waitForIdle();});
 expect(location.hash).toBe(route);expect(stores.useProjectStore.getState().activeProjectId).toBe('other');expect(await stores.repository.loadOwner(owner)).toEqual(before);
});

it('rejects a payload whose compact UTF-8 fits but canonical separators exceed the existing boundary',async()=>{
 const {stores,before,route}=await setup(),doc=createEmptyProject('i'.repeat(36),'guest');
 doc.sheets[0]!.stickies=[{id:'size',x:0,y:0,text:''}];
 const emptyBytes=new Blob([JSON.stringify(doc)]).size;doc.sheets[0]!.stickies[0]!.text='x'.repeat(1_999_999-emptyBytes);
 expect(new Blob([JSON.stringify(doc)]).size).toBe(1_999_999);send(doc);
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('2 000 000'));
 expect(await stores.repository.loadOwner('guest')).toEqual(before);expect(location.hash).toBe(route);
});
it('accepts a pretty file larger than the canonical boundary when its normalized payload fits',async()=>{
 const {stores}=await setup(),doc=createEmptyProject('i'.repeat(36),'guest');
 doc.sheets[0]!.stickies=Array.from({length:1000},(_,index)=>({id:`note${index}`,x:0,y:0,text:''}));
 const emptyBytes=new Blob([JSON.stringify(doc)]).size;doc.sheets[0]!.stickies[0]!.text='x'.repeat(1_950_000-emptyBytes);
 const file=send(doc,true);expect(file.size).toBeGreaterThan(2_000_000);
 await waitFor(()=>expect(stores.useProjectStore.getState().activeProjectId).not.toBe('current'));
 expect((await stores.repository.loadOwner('guest')).projects).toHaveLength(2);
});
// Byte totals were prepared with Python json.loads(JSON.stringify(doc)) followed by
// json.dumps(..., ensure_ascii=False, default=str, allow_nan=False). Dates and guest
// UUID replacement retain the same wire length. Keep the oracle independent of App.
function canonicalBoundaryDocument(coordinate:number,targetBytes:number){
 const doc=createEmptyProject('12345678-1234-1234-1234-123456789012','guest');
 doc.sheets[0]!.stickies=Array.from({length:201},(_,index)=>({id:`note${index}`,x:coordinate,y:coordinate,text:''}));
 const emptyCanonicalBytes=coordinate===0?13_043:14_651;
 let remaining=targetBytes-emptyCanonicalBytes;
 for(const note of doc.sheets[0]!.stickies){
  const pairs=Math.min(4999,Math.floor(remaining/3));note.text='я '.repeat(pairs);remaining-=pairs*3;
  if(remaining===1){note.text+='x';remaining=0;}else if(remaining===2){note.text+='я';remaining=0;}
 }
 if(remaining)throw new Error('Canonical boundary fixture capacity exceeded.');
 return doc;
}
it('rejects Python canonical overflow from legal exponent coordinates before any import write',async()=>{
 const {stores,before,route,undo}=await setup();send(canonicalBoundaryDocument(1e-7,2_000_402));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toContain('2 000 000'));
 expect(stores.useProjectStore.getState().activeProjectId).toBe('current');expect(location.hash).toBe(route);
 expect(history.state.preserved).toBe('entry');expect(await stores.repository.loadOwner('guest')).toEqual(before);
 expect(stores.useProjectStore.getState().historyBySheetId).toEqual(undo);
});
it.each([0,0.000001])('accepts the exact Python canonical boundary with coordinate %s through the real store',async coordinate=>{
 const {stores}=await setup();send(canonicalBoundaryDocument(coordinate,2_000_000));
 await waitFor(()=>expect(stores.useProjectStore.getState().activeProjectId).not.toBe('current'));
 const active=stores.useProjectStore.getState().projects[stores.useProjectStore.getState().activeProjectId!]!;
 expect(active.sheets[0]!.stickies[0]!.x).toBe(coordinate);expect(screen.queryByRole('alert')).toBeNull();
 expect((await stores.repository.loadOwner('guest')).projects).toHaveLength(2);
});
it('rechecks a checker role before a delayed team file can reach the API or persistence',async()=>{
 const stores=await createClientStores({databaseName:`team-import-role-${crypto.randomUUID()}`});opened.push(stores);
 const owner='user:team:user',user={id:'user',team_id:'team',team_code:'team',team_title:'Команда',login:'analyst',role:'analyst' as const};
 stores.useAuthStore.setState({status:'authenticated',ownerKey:owner,user});await stores.useProjectStore.getState().initialize(owner);
 await stores.useProjectStore.getState().openProject(createEmptyProject('current','team'));
 history.replaceState({pfNavigationIndex:0},'','/#project=current&sheet=sheet_1&view=editor');
 const api=vi.spyOn(stores.api,'createProject').mockImplementation(async(_name,doc)=>({...doc!,id:'unauthorized-import'}));
 render(<App stores={stores}/>);await screen.findByRole('region',{name:'Холст процесса'});const held=delayedFile();
 act(()=>stores.useAuthStore.setState({user:{...user,role:'checker'}}));const before=await stores.repository.loadOwner(owner),route=location.hash;
 const doc=createEmptyProject('incoming','team');await act(async()=>{held.finish(JSON.stringify(doc));await held.pending;await stores.useProjectStore.getState().waitForIdle();});
 expect(api).not.toHaveBeenCalled();expect(await stores.repository.loadOwner(owner)).toEqual(before);expect(location.hash).toBe(route);
});
