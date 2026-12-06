// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,beforeAll,expect,it,vi} from 'vitest';
import {App} from '../App';
import {createEmptyProject,createEmptySheet} from '../data/defaultConfigs';
import {createClientStores} from '../store/clientStores';
import type {ClientStores} from './types';

const opened:ClientStores[]=[];
beforeAll(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true;};HTMLDialogElement.prototype.close=function(){this.open=false;};});
afterEach(()=>{cleanup();opened.splice(0).forEach(store=>store.close());vi.restoreAllMocks();history.replaceState(null,'','/');localStorage.clear();});

async function setup(){
 const stores=await createClientStores({databaseName:`snapshot-list-lifetime-${crypto.randomUUID()}`});opened.push(stores);
 await stores.useAuthStore.getState().enterGuest();await waitFor(()=>expect(stores.useProjectStore.getState().loading).toBe(false));
 const project=createEmptyProject('p','guest');project.sheets[0]!.name='Снимок прежнего контекста';project.sheets.push(createEmptySheet('sheet_2','Второй лист'));
 await stores.useProjectStore.getState().openProject(createEmptyProject('other','guest'));
 await stores.useProjectStore.getState().openProject(project);
 history.replaceState({pfNavigationIndex:0},'','/#project=p&sheet=sheet_1&view=editor');
 const view=render(<App stores={stores}/>);await screen.findByRole('region',{name:'Холст процесса'});
 fireEvent.click(screen.getByText('Файл',{exact:true}));fireEvent.click(screen.getByRole('button',{name:'Сохранить снимок локально'}));
 await waitFor(async()=>expect(await stores.repository.listDraftRuns('guest')).toHaveLength(1));
 return{stores,view};
}

async function delayRealSnapshotRead(stores:ClientStores){
 const read=stores.repository.listDraftRuns.bind(stores.repository);
 let reached!:()=>void,release!:()=>void;
 const readCompleted=new Promise<void>(resolve=>{reached=resolve;}),held=new Promise<void>(resolve=>{release=resolve;});
 vi.spyOn(stores.repository,'listDraftRuns').mockImplementation(async owner=>{
  const rows=await read(owner);reached();await held;return rows;
 });
 fireEvent.click(screen.getByText('Файл',{exact:true}));fireEvent.click(screen.getByRole('button',{name:'Локальные снимки'}));
 await act(async()=>{await readCompleted;});
 return{read,release:async()=>{release();await held;}};
}

it.each(['owner','owner ABA','same-owner generation','project','sheet','unmount'] as const)('does not publish or export an old real snapshot read after %s changes',async change=>{
 const {stores,view}=await setup(),pending=await delayRealSnapshotRead(stores);
 const otherOwner='user:new-team:new-user';
 await act(async()=>{
  if(change==='owner'||change==='owner ABA'){
   stores.useAuthStore.setState({ownerKey:otherOwner,status:'offline',user:{id:'new-user',team_id:'new-team',team_code:'n',team_title:'Новая команда',login:'new',role:'analyst'}});
   await stores.useProjectStore.getState().initialize(otherOwner);
   await stores.useProjectStore.getState().openProject(createEmptyProject('p','new-team'));
  }
  if(change==='owner ABA'||change==='same-owner generation'){
   stores.useAuthStore.setState({ownerKey:'guest',status:'guest',user:null});
   await stores.useProjectStore.getState().initialize('guest');
  }
  if(change==='project'||change==='sheet'){
   if(change==='project')await stores.useProjectStore.getState().openProject(stores.useProjectStore.getState().projects.other!);
   else await stores.useProjectStore.getState().setActiveSheet('p','sheet_2');
   history.replaceState({pfNavigationIndex:1},'',change==='project'?'/#project=other&sheet=sheet_1&view=editor':'/#project=p&sheet=sheet_2&view=editor');
   window.dispatchEvent(new HashChangeEvent('hashchange'));
  }
  if(change==='unmount')view.unmount();
 });
 const owner=stores.useAuthStore.getState().ownerKey!,before=await stores.repository.loadOwner(owner),route=location.hash;
 await act(async()=>{await pending.release();});
 expect(screen.queryByRole('dialog',{name:'Локальные снимки расчёта'})).toBeNull();
 expect(screen.queryByRole('button',{name:'Экспорт снимка JSON'})).toBeNull();
 expect(await stores.repository.loadOwner(owner)).toEqual(before);expect(location.hash).toBe(route);
 expect(await pending.read('guest')).toHaveLength(1);
 if(change==='owner')expect(await pending.read(otherOwner)).toEqual([]);
});

it('allows reading existing snapshots with an unfinished numeric draft without applying it',async()=>{
 const {stores}=await setup();
 fireEvent.click(screen.getByText('Параметры',{exact:true}));fireEvent.click(screen.getByRole('button',{name:'Параметры смены и такта'}));
 fireEvent.change(screen.getByLabelText('Такт, с'),{target:{value:'-'}});
 const before=await stores.repository.loadOwner('guest');
 fireEvent.click(screen.getByText('Файл',{exact:true}));fireEvent.click(screen.getByRole('button',{name:'Локальные снимки'}));
 const dialog=await screen.findByRole('dialog',{name:'Локальные снимки расчёта'});
 expect(within(dialog).getByText('Снимок прежнего контекста')).toBeTruthy();
 expect(within(dialog).getByRole('button',{name:'Экспорт снимка JSON'})).toBeTruthy();
 expect(await stores.repository.loadOwner('guest')).toEqual(before);
});
