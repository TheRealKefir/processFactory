import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { ClientStores } from './app/types';
import { compactAnalysisSnapshot } from './api/runDto';
import { analyzeSheet } from './engine/index';
import { createEmptyProject, createEmptySheet } from './data/defaultConfigs';
import { migrateProjectDocument, type ProcessSheet, type ProjectDocument } from './types/domain';
import { UnsupportedSchemaVersionError } from './types/documentVersion';
import { AuthScreen } from './features/auth/AuthScreen';
import { ProjectsScreen } from './features/projects/ProjectsScreen';
import { MapProblemDialog, type MapProblemGuard } from './features/editor/MapProblemDialog';
import { createMapProblem, mapObjectTitle, type MapProblemContext } from './features/editor/mapProblems';
import { addElement, deleteElement, duplicateSelection, labels, type ElementKind } from './features/editor/model';
import type { MetricsDraftCache } from './features/metrics/types';
import { NumericDraftProvider, type SharedNumericDraft } from './components/NumericField';
import type { DraftRun } from './storage/indexedDb';
import type { MetricsTab } from './features/metrics/types';
import { Dialog } from './components/Dialog';
import { SettingsDialog } from './app/SettingsDialog';
import { LossConflictDialog } from './app/LossConflictDialog';
import { TeamDialog } from './app/TeamDialog';
const LazyEditorView = lazy(() => import('./features/editor/EditorView').then(module => ({ default: module.EditorView })));
const LazyMetricsView = lazy(() => import('./features/metrics/MetricsView').then(module => ({ default: module.MetricsView })));
const RouteLoading = () => <div className="notice" role="status">Открывается раздел…</div>;
const EditorView = (props: ComponentProps<typeof LazyEditorView>) => <Suspense fallback={<RouteLoading />}><LazyEditorView {...props} /></Suspense>;
const MetricsView = (props: ComponentProps<typeof LazyMetricsView>) => <Suspense fallback={<RouteLoading />}><LazyMetricsView {...props} /></Suspense>;
function route(){const p=new URLSearchParams(location.hash.slice(1));return{project:p.get('project'),sheet:p.get('sheet'),view:p.get('view')??'projects',tab:(p.get('tab')??'summary') as MetricsTab};}
type AppViewport = { x: number; y: number; scale: number };
type SpotlightOrigin = {
  projectId: string;
  sheetId: string;
  tab: MetricsTab;
  slice: string;
  scrollY: number;
  viewport: AppViewport;
  spotlightViewport: AppViewport;
  focusKey: string | null;
  targetId: string;
  targetSheetId?: string;
};
function historySpotlightOrigin(): SpotlightOrigin | null {
  const value = history.state?.pfSpotlightOrigin as SpotlightOrigin | null | undefined;
  return value && typeof value.projectId === 'string' && typeof value.sheetId === 'string' ? value : null;
}
const SPOTLIGHT_VIEW_LEVEL_CHANGE = Symbol('spotlight-view-level-change');
function Menu({title,children}:{title:string;children:ReactNode}){return <details className="menu" onKeyDown={e=>{const controls=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();}if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();e.currentTarget.open=true;const i=controls.indexOf(document.activeElement as HTMLButtonElement);controls[(i+(e.key==='ArrowDown'?1:-1)+controls.length)%controls.length]?.focus();}}}><summary>{title}</summary><div className="menu-content" onClick={e=>{if((e.target as HTMLElement).closest('button'))e.currentTarget.closest('details')?.removeAttribute('open');}}>{children}</div></details>;}
export function App({stores,onDraftValidityChange,onReloadSafetyChange}:{stores:ClientStores;onDraftValidityChange?:(valid:boolean)=>void;onReloadSafetyChange?:(safe:boolean)=>void}){const auth=stores.useAuthStore();const state=stores.useProjectStore();const [nav,setNav]=useState(route),[commandsOpen,setCommandsOpen]=useState(false),[selection,setSelection]=useState<string[]>([]),[dialog,setDialog]=useState<'shift'|'finance'|'project'|'about'|'templates'|'sheet'|'team'|'sync'|'snapshots'|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[invalidDrafts,setInvalidDrafts]=useState<Set<string>>(()=>new Set()),[sheetName,setSheetName]=useState(''),[initialLoss,setInitialLoss]=useState<string|undefined>(),[viewports,setViewports]=useState<Record<string,AppViewport>>({});const [metricsSlices,setMetricsSlices]=useState<Record<string,string>>({});const [spotlightOrigin,setSpotlightOrigin]=useState<SpotlightOrigin|null>(()=>historySpotlightOrigin());const spotlightOriginRef=useRef<SpotlightOrigin|null>(spotlightOrigin);const [spotlightRestore,setSpotlightRestore]=useState<SpotlightOrigin|null>(null);const input=useRef<HTMLInputElement>(null);const draftOwner=useMemo(()=>({numeric:new Map<string,SharedNumericDraft>(),metrics:{numeric:new Map(),losses:new Map()} as MetricsDraftCache}),[auth.ownerKey]);const activeDraftOwner=useRef(draftOwner);activeDraftOwner.current=draftOwner;const numericDraftCache=draftOwner.numeric;const metricsDraftCache=draftOwner.metrics;const[localSnapshots,setLocalSnapshots]=useState<DraftRun[]>([]);const[copied,setCopied]=useState<{sheetId:string;id:string}|null>(null);const [checkerLevel,setCheckerLevel]=useState<ProcessSheet['viewLevel']>('stations');
 const [mapProblem,setMapProblem]=useState<(MapProblemContext & {ownerKey:string|null})|null>(null);
 const mapProblemContext=useRef(mapProblem);mapProblemContext.current=mapProblem;
 const [problemNotice,setProblemNotice]=useState('');
 const mapProblemGuard=useRef<MapProblemGuard|null>(null);
 const currentHash=useRef(location.hash);
 const navigationIndex=useRef(typeof history.state?.pfNavigationIndex==='number'?history.state.pfNavigationIndex:0);
 const ownerKeyRef=useRef(auth.ownerKey);
 const registerMapProblemGuard=useCallback((guard:MapProblemGuard|null)=>{mapProblemGuard.current=guard;},[]);
 const transition=useCallback((action:()=>void)=>{if(mapProblemGuard.current)mapProblemGuard.current(()=>{mapProblemGuard.current=null;setMapProblem(null);action();});else action();},[]);
 const selected=selection.at(-1)??null;
 const setSelected=useCallback((id:string|null,additive=false)=>transition(()=>setSelection(before=>id===null?[]:additive?(before.includes(id)?before.filter(item=>item!==id):[...before,id]):[id])),[transition]);
 useEffect(()=>{if(ownerKeyRef.current===auth.ownerKey)return;ownerKeyRef.current=auth.ownerKey;setPendingLocalActions(0);mapProblemGuard.current=null;setMapProblem(null);setDialog(null);setSelection([]);setNotice('');setProblemNotice('');setInvalidDrafts(new Set());setUnsafeReloadScopes(new Set());setLocalSnapshots([]);setCopied(null);setMetricsSlices({});spotlightOriginRef.current=null;setSpotlightOrigin(null);setSpotlightRestore(null);},[auth.ownerKey]);
 const project=state.projects[nav.project??''];const sheet=project?.sheets.find(s=>s.id===nav.sheet)??project?.sheets.find(s=>s.id===project.activeSheetId)??project?.sheets[0];const readOnly=auth.user?.role==='checker';
 const activeDraftPrefix=project&&sheet?`${project.id}:${sheet.id}:`:null;
 const activeNumericDirty=!!activeDraftPrefix&&[...numericDraftCache,...metricsDraftCache.numeric].some(([id,draft])=>id.startsWith(activeDraftPrefix)&&draft.dirty);
 const draftValid=!activeDraftPrefix||(!activeNumericDirty&&![...invalidDrafts].some(id=>id.startsWith(activeDraftPrefix)));
 const [unsafeReloadScopes,setUnsafeReloadScopes]=useState<Set<string>>(()=>new Set());
 const [pendingLocalActions,setPendingLocalActions]=useState(0);
 const trackLocalAction=useCallback(async <T,>(action:()=>T|Promise<T>):Promise<T>=>{
  if(activeDraftOwner.current!==draftOwner)throw new Error('Сессия изменилась. Повторите действие в текущем проекте.');
  setPendingLocalActions(count=>count+1);
  try{return await action();}finally{if(activeDraftOwner.current===draftOwner)setPendingLocalActions(count=>count-1);}
 },[draftOwner]);
 const reportReloadSafety=useCallback((scope:string,safe:boolean)=>{
  if(activeDraftOwner.current!==draftOwner||stores.useAuthStore.getState().ownerKey!==auth.ownerKey)return;
  setUnsafeReloadScopes(current=>{
   if(current.has(scope)===!safe)return current;
   const next=new Set(current);if(safe)next.delete(scope);else next.add(scope);return next;
  });
 },[stores,auth.ownerKey,draftOwner]);
 // The caches span all sheets and remain alive when their fields are unmounted.
 // Read them after child effects have published their current draft state.
 useEffect(()=>{
  const numericDirty=[...numericDraftCache.values(),...metricsDraftCache.numeric.values()].some(value=>value.dirty);
  const lossDirty=[...metricsDraftCache.losses.values()].some(value=>value.dirty||Object.values(value.drafts).some(item=>item.dirty));
  const metricsPending=[...metricsDraftCache.pending?.values()??[]].some(count=>count>0);
  onReloadSafetyChange?.(!numericDirty&&!lossDirty&&!metricsPending&&unsafeReloadScopes.size===0&&pendingLocalActions===0&&!mapProblem&&draftValid);
 });
 const reportDraft=useCallback((valid:boolean,fieldId='metrics')=>{
  if(activeDraftOwner.current!==draftOwner||stores.useAuthStore.getState().ownerKey!==auth.ownerKey)return;
  setInvalidDrafts(current=>{const next=new Set(current);if(valid)next.delete(fieldId);else next.add(fieldId);return next;});
 },[stores,auth.ownerKey,draftOwner]);
 const reportMetricsDraft=useCallback((valid:boolean)=>reportDraft(valid,`${project?.id??''}:${sheet?.id??''}:metrics`),[reportDraft,project?.id,sheet?.id]);
 useEffect(()=>{onDraftValidityChange?.(draftValid);},[draftValid,onDraftValidityChange]);
 const resetDrafts=()=>setInvalidDrafts(new Set());
 const requireServer=()=>{if(stores.useAuthStore.getState().status!=='authenticated'||!stores.useProjectStore.getState().online)throw new Error('Подключитесь к сети и восстановите сессию команды для этого действия.');};
 const canUseServer=auth.status==='authenticated'&&state.online;
 const navigate=(patch:Partial<ReturnType<typeof route>>)=>transition(()=>{const next={...nav,...patch};const nextOrigin=next.view==='editor'?spotlightOriginRef.current:null;const params=new URLSearchParams();Object.entries(next).forEach(([k,v])=>{if(v)params.set(k,v);});const hash='#'+params.toString();if(hash!==currentHash.current){navigationIndex.current+=1;history.pushState({...history.state,pfNavigationIndex:navigationIndex.current,pfSpotlightOrigin:nextOrigin},'',hash);currentHash.current=hash;}if(next.view!=='editor'&&spotlightOriginRef.current){spotlightOriginRef.current=null;setSpotlightOrigin(null);setSpotlightRestore(null);}setNav(next);});
 useEffect(()=>{
  history.replaceState({...history.state,pfNavigationIndex:navigationIndex.current},'');
  let restoring: {delta:number;hash:string;index:number}|null=null;
  const change=()=>{
   const nextHash=location.hash;
   let nextIndex=typeof history.state?.pfNavigationIndex==='number'?history.state.pfNavigationIndex:navigationIndex.current+1;
   if(restoring){
    if(nextHash!==restoring.hash||nextIndex!==restoring.index)return;
    const {delta}=restoring;restoring=null;
    transition(()=>history.go(-delta));
    return;
   }
   if(nextHash===currentHash.current&&nextIndex===navigationIndex.current)return;
   // A direct hash edit creates a new entry but inherits its predecessor's state.
   if(nextIndex===navigationIndex.current){nextIndex+=1;history.replaceState({...history.state,pfNavigationIndex:nextIndex},'');}
   if(mapProblemGuard.current){
    const delta=navigationIndex.current-nextIndex;
    restoring={delta,hash:currentHash.current,index:navigationIndex.current};
    // Return to the original entry, preserving both the history index and destination.
    history.go(delta);
    return;
   }
   const nextRoute=route(),previousOrigin=spotlightOriginRef.current,nextOrigin=historySpotlightOrigin();
   if(nextOrigin)setSpotlightRestore(null);
   else if(previousOrigin&&nextRoute.view==='metrics'&&nextRoute.project===previousOrigin.projectId&&nextRoute.sheet===previousOrigin.sheetId)setSpotlightRestore(previousOrigin);
   else setSpotlightRestore(null);
   spotlightOriginRef.current=nextOrigin;setSpotlightOrigin(nextOrigin);
   navigationIndex.current=nextIndex;currentHash.current=nextHash;setNav(nextRoute);
  };
  window.addEventListener('popstate',change);window.addEventListener('hashchange',change);
  return()=>{window.removeEventListener('popstate',change);window.removeEventListener('hashchange',change);};
 },[transition]);
 useEffect(()=>{if(auth.status==='guest')localStorage.setItem('pf_guest','1');else if(auth.status==='authenticated')localStorage.removeItem('pf_guest');},[auth.status]);
 useEffect(()=>{let current=true;let restoring=false;const connectivity=()=>{const connected=navigator.onLine;stores.useProjectStore.getState().setOnline(connected);if(!connected||restoring||stores.useAuthStore.getState().status!=='offline')return;restoring=true;void stores.useAuthStore.getState().restoreSession().then(()=>{if(current&&navigator.onLine&&stores.useAuthStore.getState().status==='authenticated')return stores.useProjectStore.getState().sync();}).catch(caught=>{if(current)setError(caught instanceof Error?caught.message:'Не удалось восстановить сессию.');}).finally(()=>{restoring=false;});};window.addEventListener('online',connectivity);window.addEventListener('offline',connectivity);stores.useProjectStore.getState().setOnline(navigator.onLine);return()=>{current=false;window.removeEventListener('online',connectivity);window.removeEventListener('offline',connectivity);};},[stores]);
 useEffect(()=>{if(!state.outbox.length||!state.online||auth.status!=='authenticated')return;const timer=setTimeout(()=>void stores.useProjectStore.getState().sync().catch(e=>setError(e.message)),700);return()=>clearTimeout(timer);},[state.outbox,state.online,auth.status]);
 const transientStepSpotlight=!!spotlightOrigin&&nav.view==='editor'&&!!sheet&&sheet.viewLevel==='stations'&&sheet.nodes.some(node=>node.id===spotlightOrigin.targetId&&node.kind==='step');const analyses=useMemo(()=>project?Object.fromEntries(project.sheets.map(s=>[s.id,analyzeSheet(s)])):{},[project]);const analysis=sheet?analyses[sheet.id]:undefined;
 const run=(action:()=>void|Promise<unknown>)=>{void trackLocalAction(action).catch(e=>setError(e instanceof Error?e.message:'Не удалось выполнить действие.'));};
 const open=async(doc:ProjectDocument)=>{await stores.useProjectStore.getState().openProject(doc);navigate({project:doc.id,sheet:doc.activeSheetId,view:'editor'});setSelected(null);resetDrafts();};
 const create=async(name='Новый процесс')=>{if(readOnly)throw new Error('Редактирование недоступно в режиме просмотра.');if(auth.status!=='guest')requireServer();const doc=auth.status==='guest'?createEmptyProject(crypto.randomUUID(),'guest',name,new Date().toISOString()):await stores.api.createProject(name);await open(doc);};
 useEffect(()=>{if(!nav.project||project||state.loading||!auth.ownerKey)return;if(auth.status==='authenticated')void stores.api.getProject(nav.project).then(open).catch(e=>setError(e.message));},[nav.project,auth.ownerKey,state.loading]);
 const edit=(fn:(s:ProcessSheet)=>void):Promise<void>=>trackLocalAction(async()=>{if(!project||!sheet||readOnly)throw new Error('Редактирование недоступно в режиме просмотра.');try{await stores.useProjectStore.getState().editSheet(project.id,sheet.id,current=>{const level=current.viewLevel;fn(current);if(transientStepSpotlight&&current.viewLevel!==level)throw SPOTLIGHT_VIEW_LEVEL_CHANGE;});}catch(error){if(error===SPOTLIGHT_VIEW_LEVEL_CHANGE){setNotice('Режим детализации временный до возврата из подсветки.');return;}throw error;}setNotice('Изменения сохранены локально.');});
 const copy=()=>{if(selected&&sheet){setCopied({sheetId:sheet.id,id:selected});setNotice('Объект скопирован.');}};
 const paste=()=>{if(!copied||!sheet||copied.sheetId!==sheet.id||readOnly)return;const id=crypto.randomUUID();run(async()=>{await edit(s=>{duplicateSelection(s,copied.id,id);});setSelected(id);});};
 const deleteSelected=()=>{if(!selection.length||readOnly)return;if(confirm('Удалить выбранные объекты вместе со связями?'))run(async()=>{await edit(s=>{selection.forEach(id=>deleteElement(s,id));});setSelected(null);});};
 const sheetChange=(id:string)=>transition(()=>{navigate({sheet:id});setSelected(null);resetDrafts();if(!readOnly&&project)run(()=>stores.useProjectStore.getState().setActiveSheet(project.id,id));});
 const exportJson=()=>{if(!project)return;const data=structuredClone(project);delete data.syncMetadata;const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${project.name.replace(/[^\p{L}\p{N}_-]/gu,'_')}.json`;a.click();URL.revokeObjectURL(url);};
 const importFile=async(file:File)=>{if(readOnly)throw new Error('Редактирование недоступно в режиме просмотра.');if(auth.status!=='guest')requireServer();if(file.size>10*1024*1024)throw new Error('Файл JSON больше10 МБ.');const migration=migrateProjectDocument(JSON.parse(await file.text()));const doc=migration.document;if(!doc.sheets.length||doc.sheets.length>30)throw new Error('Проект должен содержать от1 до30 листов.');doc.sheets.forEach(s=>analyzeSheet(s));if(auth.status==='guest'){doc.id=crypto.randomUUID();doc.teamId='guest';doc.version=1;doc.updatedAt=new Date().toISOString();delete doc.syncMetadata;await open(doc);}else await open(await stores.api.createProject(doc.name,doc));setNotice('JSON импортирован. Проверьте диагностику схемы.');};
 const logout=()=>{localStorage.removeItem('pf_guest');run(async()=>{await auth.logout();navigate({view:'projects',project:null,sheet:null});});};
 const addSheet=async(s=createEmptySheet(crypto.randomUUID(),`Лист ${(project?.sheets.length??0)+1}`))=>{if(!project)return;await stores.useProjectStore.getState().addSheet(project.id,s);sheetChange(s.id);};
 const focus=(id:string,targetSheetId=sheet?.id)=>{
  const targetSheet=project?.sheets.find(item=>item.id===targetSheetId);
  if(!targetSheet)return;
  const obj=targetSheet.nodes.find(n=>n.id===id)??targetSheet.groups.find(n=>n.id===id);
  const defaultSpotlightViewport=obj?{x:100-obj.x,y:120-obj.y,scale:1}:viewports[targetSheet.id]??{x:20,y:20,scale:1};
  if(nav.view==='metrics'&&project&&sheet){
   const active=document.activeElement;
   const origin:SpotlightOrigin={projectId:project.id,sheetId:sheet.id,targetSheetId:targetSheet.id,tab:nav.tab,slice:metricsSlices[`${project.id}:${sheet.id}`]??'',scrollY:window.scrollY,viewport:viewports[sheet.id]??{x:20,y:20,scale:1},spotlightViewport:defaultSpotlightViewport,focusKey:active instanceof HTMLElement?active.dataset.spotlightOrigin??null:null,targetId:id};
   spotlightOriginRef.current=origin;setSpotlightOrigin(origin);
  }
  setSelected(id);navigate({view:'editor',sheet:targetSheet.id});
  if(obj)setViewports(v=>({...v,[targetSheet.id]:defaultSpotlightViewport}));
 };
 const returnFromSpotlight=()=>transition(()=>{
  const origin=spotlightOriginRef.current;if(!origin)return;
  const targetProject=stores.useProjectStore.getState().projects[origin.projectId];
  const targetSheet=targetProject?.sheets.find(item=>item.id===origin.sheetId);
  let nextRoute:ReturnType<typeof route>;
  if(targetProject&&targetSheet){
   const focusedSheet=targetProject.sheets.find(item=>item.id===(origin.targetSheetId??origin.sheetId));
   const targetExists=focusedSheet&&[...focusedSheet.nodes,...focusedSheet.groups,...focusedSheet.edges,...focusedSheet.stickies].some(item=>item.id===origin.targetId);
   if(!targetExists)setNotice('Выбранный объект удалён. Открыт исходный лист.');
   setMetricsSlices(values=>({...values,[`${origin.projectId}:${origin.sheetId}`]:origin.slice}));
   setViewports(values=>({...values,[origin.sheetId]:origin.viewport}));
   setSpotlightRestore(origin);
   nextRoute={project:origin.projectId,sheet:origin.sheetId,view:'metrics',tab:origin.tab};
  }else{
   setNotice('Исходный лист недоступен. Открыт доступный контекст.');
   setSpotlightRestore(null);
   nextRoute=project&&sheet?{project:project.id,sheet:sheet.id,view:'metrics',tab:origin.tab}:{project:null,sheet:null,view:'projects',tab:origin.tab};
  }
  const params=new URLSearchParams();Object.entries(nextRoute).forEach(([key,value])=>{if(value)params.set(key,value);});
  const hash='#'+params.toString();
  history.replaceState({...history.state,pfSpotlightOrigin:null},'',hash);
  currentHash.current=hash;setNav(nextRoute);
  spotlightOriginRef.current=null;setSpotlightOrigin(null);setSelection([]);
 });
 useEffect(()=>{
  if(spotlightOrigin&&nav.project===spotlightOrigin.projectId&&nav.sheet===(spotlightOrigin.targetSheetId??spotlightOrigin.sheetId)&&nav.view==='editor'){
   setSelected(spotlightOrigin.targetId);setViewports(values=>({...values,[spotlightOrigin.targetSheetId??spotlightOrigin.sheetId]:spotlightOrigin.spotlightViewport}));return;
  }
  const origin=spotlightRestore;
  if(!origin||nav.project!==origin.projectId||nav.sheet!==origin.sheetId||nav.view!=='metrics'||nav.tab!==origin.tab)return;
  setMetricsSlices(values=>({...values,[`${origin.projectId}:${origin.sheetId}`]:origin.slice}));
  setViewports(values=>({...values,[origin.sheetId]:origin.viewport}));
  const restoreFocus=()=>{
   const heading=document.querySelector<HTMLElement>('.mx-header h1');
   if(!heading)return false;
   window.scrollTo(0,origin.scrollY);
   const selector=origin.focusKey?document.querySelector<HTMLElement>(`[data-spotlight-origin="${CSS.escape(origin.focusKey)}"]`):null;
   (selector??heading).focus({preventScroll:true});
   setSpotlightRestore(current=>current===origin?null:current);
   return true;
  };
  if(restoreFocus())return;
  const observer=new MutationObserver(()=>{if(restoreFocus())observer.disconnect();});
  observer.observe(document.body,{childList:true,subtree:true});
  return()=>observer.disconnect();
 },[nav.project,nav.sheet,nav.view,nav.tab,spotlightOrigin,spotlightRestore,setSelected]);
 const saveLocalSnapshot=async()=>{if(!project||!sheet||!auth.ownerKey)throw new Error('Сначала откройте проект.');if(!draftValid)throw new Error('Завершите ввод перед сохранением снимка.');const current=stores.useProjectStore.getState().projects[project.id]?.sheets.find(item=>item.id===sheet.id);if(!current)throw new Error('Лист не найден.');await stores.repository.putDraftRun(auth.ownerKey,{id:crypto.randomUUID(),projectId:project.id,sheetId:sheet.id,inputSnapshot:structuredClone(current),analysis:compactAnalysisSnapshot(analyzeSheet(current))});setNotice('Снимок расчёта сохранён локально. Серверная приёмка не выполнялась.');};
 const showLocalSnapshots=async()=>{if(!auth.ownerKey)return;setLocalSnapshots((await stores.repository.listDraftRuns(auth.ownerKey)).filter(item=>item.projectId===project?.id));setDialog('snapshots');};
 const sync=()=>{requireServer();return stores.useProjectStore.getState().sync();};
 const saveRun=async()=>{requireServer();if(!project||!sheet)throw new Error('Сначала откройте лист.');if(!draftValid)throw new Error('Исправьте незавершённый ввод перед сохранением прогона.');await sync();const latest=stores.useProjectStore.getState().projects[project.id];if(!latest||latest.syncMetadata?.syncState==='conflict'||stores.useProjectStore.getState().outbox.some(op=>op.projectId===project.id))throw new Error('Сначала синхронизируйте проект и разрешите конфликты.');const current=latest.sheets.find(s=>s.id===sheet.id)!;return stores.api.createRun(latest.id,current,analyzeSheet(current,new Date().toISOString()),latest.version);};
 const projectQueue=state.outbox.filter(operation=>operation.projectId===project?.id);const syncState=project?.syncMetadata?.syncState;const status=auth.status==='guest'?'Гостевой режим · сохранено локально':syncState==='conflict'?'Конфликт версий':auth.status==='offline'||!state.online?'Офлайн · локальная копия':projectQueue.length?`Ожидает отправки (${projectQueue.length})`:'Онлайн · синхронизировано';
 if(auth.status==='anonymous'||auth.status==='loading'&&!auth.ownerKey)return <AuthScreen stores={stores}/>;
 const versionError=state.error instanceof UnsupportedSchemaVersionError?state.error:auth.error instanceof UnsupportedSchemaVersionError?auth.error:null;
 const versionRecovery=versionError?<div className="global-error" role="alert"><p>{versionError.message}</p><p>Локальные данные сохранены без изменений. Откройте проект в приложении, поддерживающем его версию.</p></div>:null;
 if(!project||!sheet||!analysis||nav.view==='projects')return <>
  <input className="sr-only" ref={input} type="file" accept="application/json,.json" aria-label="Импорт JSON" onChange={event=>{const file=event.currentTarget.files?.[0];if(file)run(()=>importFile(file));event.currentTarget.value='';}} />
  {error&&<div className="global-error" role="alert">{error}<button type="button" onClick={()=>setError('')}>Закрыть</button></div>}
  {versionRecovery}
  <div className="sr-only" role="status" aria-live="polite">{notice}</div>
  <ProjectsScreen stores={stores} onOpen={document=>run(()=>open(document))} onCreate={name=>trackLocalAction(()=>create(name))} onImport={()=>input.current?.click()} onLogout={logout} />
 </>;

 return <>
  <input className="sr-only" ref={input} type="file" accept="application/json,.json" aria-label="Импорт JSON" onChange={event=>{const file=event.currentTarget.files?.[0];if(file)run(()=>importFile(file));event.currentTarget.value='';}} />
  {error&&<div className="global-error" role="alert">{error}<button type="button" onClick={()=>setError('')}>Закрыть</button></div>}
  {versionRecovery}
  <div className="sr-only" role="status" aria-live="polite">{notice}</div>
  <header className="app-menu">
   <button className="brand-home" type="button" onClick={()=>navigate({view:'projects'})} aria-label="Мои проекты">Производство</button>
   <button className="mobile-commands-toggle" type="button" aria-expanded={commandsOpen} onClick={()=>setCommandsOpen(value=>!value)}>Команды</button>
   <nav className={commandsOpen?'commands-open':''} aria-label="Главное меню">
    <Menu title="Файл">
     <button type="button" disabled={readOnly||(auth.status!=='guest'&&!canUseServer)} onClick={()=>run(()=>create())}>Новый проект</button>
     <button type="button" onClick={()=>navigate({view:'projects'})}>Мои проекты</button>
     <button type="button" onClick={()=>setDialog('templates')}>Открыть шаблон</button>
     <button type="button" disabled={readOnly||(auth.status!=='guest'&&!canUseServer)} onClick={()=>input.current?.click()}>Импорт JSON</button>
     <button type="button" onClick={exportJson}>Экспорт JSON</button>
     <button type="button" disabled={!draftValid} onClick={()=>run(saveLocalSnapshot)}>Сохранить снимок локально</button>
     <button type="button" onClick={()=>run(showLocalSnapshots)}>Локальные снимки</button>
     <button type="button" onClick={()=>window.print()}>Экспорт схемы и отчёта в PDF</button>
    </Menu>
    <Menu title="Правка">
     <button type="button" disabled={readOnly} onClick={()=>run(()=>state.undo(project.id,sheet.id))}>Отменить</button>
     <button type="button" disabled={readOnly} onClick={()=>run(()=>state.redo(project.id,sheet.id))}>Повторить</button>
     <button type="button" disabled={!selected} onClick={copy}>Копировать</button>
     <button type="button" disabled={readOnly||!copied||copied.sheetId!==sheet.id} onClick={paste}>Вставить</button>
     <button type="button" disabled={readOnly||!selected} onClick={deleteSelected}>Удалить</button>
    </Menu>
    <Menu title="Вставка">{Object.entries(labels).map(([kind,label])=><button type="button" key={kind} disabled={readOnly} onClick={()=>{const id=crypto.randomUUID();run(()=>edit(current=>addElement(current,kind as ElementKind,id,current.groups.find(group=>group.id===selected)?.id??current.groups[0]?.id)));setSelected(id);}}>{label}</button>)}</Menu>
    <Menu title="Формат">
     <button type="button" disabled={readOnly} onClick={()=>run(()=>edit(current=>{[...current.nodes,...current.groups,...current.stickies].forEach(object=>{object.x=Math.round(object.x/20)*20;object.y=Math.round(object.y/20)*20;});}))}>Выровнять по сетке 20 px</button>
     <button type="button" onClick={()=>readOnly?setCheckerLevel(value=>value==='stations'?'steps':'stations'):run(()=>edit(current=>{current.viewLevel=current.viewLevel==='stations'?'steps':'stations';}))}>Столы ↔ Шаги</button>
     <button type="button" onClick={()=>setViewports(value=>({...value,[sheet.id]:{x:0,y:0,scale:1}}))}>Масштаб 100%</button>
    </Menu>
    <button type="button" className={nav.view==='metrics'?'menu-active':''} onClick={()=>navigate({view:'metrics'})}>Метрики</button>
    <Menu title="Параметры">
     <button type="button" onClick={()=>setDialog('shift')}>Параметры смены и такта</button>
     <button type="button" onClick={()=>setDialog('finance')}>Финансовая модель и ставки</button>
    </Menu>
    <button type="button" onClick={()=>setDialog('about')}>О программе</button>
   </nav>
   <div className="menu-right">
    <button type="button" className={`status ${syncState==='conflict'?'warning':'sync'}`} onClick={()=>setDialog('sync')}>{status}</button>
    {auth.user?.role==='leader'&&<button type="button" disabled={!canUseServer} title={!canUseServer?'Для управления командой подключитесь к сети':undefined} onClick={()=>setDialog('team')}>Команда</button>}
    <button type="button" onClick={()=>setDialog('project')} title={project.name}>{project.name}</button>
    <button type="button" onClick={logout}>Выйти</button>
   </div>
  </header>
  {nav.view==='editor'&&spotlightOrigin&&<div className="notice"><button type="button" onClick={returnFromSpotlight}>{spotlightOrigin.tab==='losses'?'← Вернуться к 8D':'← Вернуться в Метрики'}</button></div>}
  {readOnly&&<div className="notice">Только просмотр и приёмка. Редактирование доступно другим ролям команды.</div>}
  {problemNotice&&<p className="map-problem-save-notice" role="status">{problemNotice}</p>}
  {!draftValid&&<div className="notice warning" role="status">Есть незавершённый ввод. Показатели требуют применения корректных значений; приёмка недоступна.</div>}
  <div className={`sheetbar ${nav.view==='metrics'?'metrics-sheetbar':''}`}>
   <div className="sheet-tabs" role="tablist" aria-label="Листы проекта">
    {project.sheets.map((item,index)=><button type="button" key={item.id} role="tab" aria-selected={item.id===sheet.id} tabIndex={item.id===sheet.id?0:-1} onKeyDown={event=>{
     if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
     event.preventDefault();
     const target=event.key==='Home'?0:event.key==='End'?project.sheets.length-1:(index+(event.key==='ArrowRight'?1:-1)+project.sheets.length)%project.sheets.length;
     sheetChange(project.sheets[target]!.id);
     (event.currentTarget.parentElement?.children[target] as HTMLButtonElement|undefined)?.focus();
    }} onClick={()=>sheetChange(item.id)}>{item.name}</button>)}
   </div>
   <button type="button" disabled={readOnly||project.sheets.length>=30} onClick={()=>run(()=>addSheet())}>+ Новый лист</button>
   <button type="button" onClick={()=>{setSheetName(sheet.name);setDialog('sheet');}}>Действия листа</button>
   <div className="segmented"><button type="button" aria-pressed={nav.view==='editor'} onClick={()=>navigate({view:'editor'})}>Схема</button><button type="button" aria-pressed={nav.view==='vsm'} onClick={()=>navigate({view:'vsm'})}>КПСЦ</button></div>
  </div>
  {nav.view==='metrics'?<MetricsView
   draftCache={metricsDraftCache} project={project} sheet={sheet} analysis={analysis} analyses={analyses} readOnly={readOnly}
   role={auth.user?.role??'guest'} online={canUseServer} api={stores.api}
   activeSlice={metricsSlices[`${project.id}:${sheet.id}`]??''}
   onSliceChange={slice=>setMetricsSlices(values=>({...values,[`${project.id}:${sheet.id}`]:slice}))}
   onEdit={edit} onSheetChange={sheetChange} onBack={()=>navigate({view:'editor'})} onFocus={focus}
   onSaveLoss={loss=>trackLocalAction(()=>state.saveLoss(project.id,loss))} onDeleteLoss={id=>trackLocalAction(()=>state.deleteLoss(project.id,id))}
   onAddSheet={newSheet=>trackLocalAction(()=>addSheet(newSheet))}
   onSetBaseline={id=>readOnly?Promise.reject(new Error('Редактирование недоступно в режиме просмотра.')):trackLocalAction(()=>state.setCompareBaselineSheet(project.id,id))}
   onSync={sync} onSaveRun={saveRun} initialLossId={initialLoss} activeTab={nav.tab}
   onTabChange={tab=>navigate({tab})} onDraftValidityChange={reportMetricsDraft} onReloadSafetyChange={reportReloadSafety}
  />:<EditorView
   ownerKey={auth.ownerKey} projectId={project.id} draftStale={!draftValid}
   losses={project.losses} onOpenLoss={id=>{setInitialLoss(id);navigate({view:'metrics',tab:'losses'});}}
   numericDraftCache={numericDraftCache} numericDraftScope={`${project.id}:${sheet.id}:inspector`}
   sheet={readOnly?{...sheet,viewLevel:checkerLevel}:sheet} availableSheets={project.sheets}
   onLevel={level=>readOnly?setCheckerLevel(level):run(()=>edit(current=>{current.viewLevel=level;}))}
   analysis={analysis} readOnly={readOnly} vsm={nav.view==='vsm'} spotlight={nav.view==='editor'&&!!spotlightOrigin}
   spotlightStepId={spotlightOrigin?.projectId===project.id&&(spotlightOrigin.targetSheetId??spotlightOrigin.sheetId)===sheet.id?spotlightOrigin.targetId:undefined}
   selected={selected} onSelect={setSelected} selectedIds={selection} onCopy={copy} onPaste={paste}
   canPaste={!!copied&&copied.sheetId===sheet.id} onSheetChange={sheetChange} onEdit={edit}
   onUndo={()=>run(()=>state.undo(project.id,sheet.id))} onRedo={()=>run(()=>state.redo(project.id,sheet.id))}
   onLoss={id=>{if(readOnly||selection.length!==1)return;setMapProblem({projectId:project.id,sheetId:sheet.id,entityId:id,id:crypto.randomUUID(),ownerKey:auth.ownerKey});}}
   onMetrics={()=>navigate({view:'metrics'})} onDraft={reportDraft}
   viewport={viewports[sheet.id]??{x:20,y:20,scale:1}} onViewport={value=>setViewports(before=>({...before,[sheet.id]:value}))}
  />}
  {mapProblem&&mapProblem.ownerKey===auth.ownerKey&&<MapProblemDialog
   key={`${mapProblem.ownerKey}:${mapProblem.projectId}:${mapProblem.sheetId}:${mapProblem.entityId}:${mapProblem.id}`}
   objectTitle={(()=>{const source=state.projects[mapProblem.projectId]?.sheets.find(item=>item.id===mapProblem.sheetId);return source?mapObjectTitle(source,mapProblem.entityId):undefined;})()}
   readOnly={readOnly}
   onGuardChange={registerMapProblemGuard}
   onClose={()=>{mapProblemGuard.current=null;setMapProblem(null);}}
   onSave={async fields=>{
    const currentAuth=stores.useAuthStore.getState();
    if(currentAuth.ownerKey!==mapProblem.ownerKey||currentAuth.user?.role==='checker')throw new Error('Сессия изменилась. Сохранение в исходный проект недоступно.');
    const current=stores.useProjectStore.getState();
    await current.saveLoss(mapProblem.projectId,createMapProblem(current.projects[mapProblem.projectId],mapProblem,fields));
    if(activeDraftOwner.current!==draftOwner||mapProblemContext.current?.id!==mapProblem.id||stores.useAuthStore.getState().ownerKey!==mapProblem.ownerKey)throw new Error('Сессия или контекст формы изменились. Переход отменён.');
   }}
   onSaved={()=>{
    if(mapProblemContext.current?.id!==mapProblem.id||stores.useAuthStore.getState().ownerKey!==mapProblem.ownerKey)return;
    mapProblemGuard.current=null;setMapProblem(null);
    const message=stores.useAuthStore.getState().status==='guest'?'Сохранено в этом браузере':'Сохранено локально, ожидает синхронизации';
    setProblemNotice(message);setNotice(message);
   }}
  />}
  {dialog&&<>
   {(dialog==='shift'||dialog==='finance'||dialog==='project')&&<NumericDraftProvider key={`${project.id}:${sheet.id}:settings:${dialog}`} value={{scope:`${project.id}:${sheet.id}:settings:${dialog}`,cache:numericDraftCache}}>
    <SettingsDialog section={dialog} sheet={sheet} project={project} readOnly={readOnly} onEdit={edit}
     onRename={name=>run(()=>state.renameProject(project.id,name))}
     onBaseline={id=>run(()=>state.setCompareBaselineSheet(project.id,id))}
     onClose={()=>setDialog(null)} onDraft={reportDraft} />
   </NumericDraftProvider>}
   {dialog==='snapshots'&&<Dialog title="Локальные снимки расчёта" onClose={()=>setDialog(null)}>
    <p>Предварительные снимки хранятся в этом браузере и не являются серверной приёмкой.</p>
    {localSnapshots.length?<ul>{localSnapshots.map(snapshot=><li key={snapshot.id}>
     <strong>{snapshot.inputSnapshot.name}</strong> · выпуск: {snapshot.analysis?.effectiveValidOutput??'не рассчитан'}
     <button type="button" onClick={()=>{const blob=new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=`snapshot-${snapshot.id}.json`;link.click();URL.revokeObjectURL(url);}}>Экспорт снимка JSON</button>
    </li>)}</ul>:<p>Сохранённых снимков пока нет.</p>}
   </Dialog>}
   {dialog==='team'&&auth.user&&canUseServer&&<TeamDialog api={stores.api} teamId={auth.user.team_id} onClose={()=>setDialog(null)} />}
   {dialog==='about'&&<Dialog title="О программе" onClose={()=>setDialog(null)}>
    <p>Конструктор производства: схема и КПСЦ, расчёт смены, финансовый анализ и улучшения.</p>
    <p>Расчётная методика предварительная (PROVISIONAL). Критический путь — нижняя оценка; прогноз смены учитывает конечный запас склада, транспорт и ресурсы.</p>
    <p>Метизы не включаются в итоги НЗП. При нулевом выпуске себестоимость не определяется.</p>
    <p>Отменить: Ctrl/Cmd+Z. Повторить: Ctrl/Cmd+Shift+Z. Перемещение: стрелки 20 px, Shift+стрелки 100 px. Все действия доступны кнопками.</p>
    <p>Персональные данные не запрашиваются. Гостевые проекты хранятся в браузере; экспортируйте JSON для резервной копии.</p>
   </Dialog>}
   {dialog==='templates'&&<Dialog title="Встроенные шаблоны процессов" onClose={()=>setDialog(null)}>
    <p>Встроенные шаблоны появятся в следующем обновлении — создайте схему с нуля или импортируйте JSON.</p>
    <div className="actions"><button type="button" onClick={()=>{setDialog(null);run(()=>create());}}>Создать схему с нуля</button><button type="button" onClick={()=>{setDialog(null);input.current?.click();}}>Импортировать JSON</button></div>
   </Dialog>}
   {dialog==='sheet'&&<Dialog title="Действия листа" onClose={()=>setDialog(null)}>
    <label className="field">Название листа<input disabled={readOnly} value={sheetName} onChange={event=>setSheetName(event.target.value)} /></label>
    <div className="actions">
     <button type="button" disabled={readOnly||!sheetName.trim()} onClick={()=>run(async()=>{await state.renameSheet(project.id,sheet.id,sheetName);setDialog(null);})}>Переименовать</button>
     <button type="button" disabled={readOnly||project.sheets.length>=30} onClick={()=>run(async()=>{const id=crypto.randomUUID();await state.duplicateSheet(project.id,sheet.id,id,`${sheet.name} (копия)`);sheetChange(id);setDialog(null);})}>Дублировать лист</button>
     <button type="button" disabled={readOnly} onClick={()=>run(async()=>{await state.setCompareBaselineSheet(project.id,sheet.id);setDialog(null);})}>Сделать базовым для сравнения</button>
     <button type="button" disabled={readOnly||project.sheets.length===1} onClick={()=>{if(window.confirm(`Удалить лист «${sheet.name}»? Сначала удалите связанные карточки 8D.`))run(async()=>{await state.deleteSheet(project.id,sheet.id);setDialog(null);navigate({sheet:null});});}}>Удалить лист</button>
    </div>
   </Dialog>}
   {dialog==='sync'&&<LossConflictDialog stores={stores} projectId={project.id} onClose={()=>setDialog(null)} />}
  </>}
 </>;
}
