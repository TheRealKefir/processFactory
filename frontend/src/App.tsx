import { WorkspaceMenu as Menu } from './app/WorkspaceMenu';
import type { AnalysisSection } from './types/workspaceUi';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import type { ClientStores } from './app/types';
import { compactAnalysisSnapshot } from './api/runDto';
import { analyzeSheet } from './engine/index';
import { createDefaultProject, createEmptySheet } from './data/defaultConfigs';
import { migrateProjectDocument, type ProcessSheet, type ProjectDocument } from './types/domain';
import { UnsupportedSchemaVersionError } from './types/documentVersion';
import { AuthScreen } from './features/auth/AuthScreen';
import { ProjectsScreen } from './features/projects/ProjectsScreen';
import { MapProblemDialog, type MapProblemGuard } from './features/editor/MapProblemDialog';
import { createMapProblem, mapObjectTitle, type MapProblemContext } from './features/editor/mapProblems';
import { duplicateSelection, labels, type ElementKind } from './features/editor/model';
import type { MetricsDraftCache } from './features/metrics/types';
import { NumericDraftProvider, type SharedNumericDraft } from './components/NumericField';
import type { DraftRun } from './storage/indexedDb';
import type { MetricsTab } from './features/metrics/types';
import { Dialog } from './components/Dialog';
import { SettingsDialog } from './app/SettingsDialog';
import { LossConflictDialog } from './app/LossConflictDialog';
import { TeamDialog } from './app/TeamDialog';
import { validateHierarchy } from './hierarchy/validation';
import { checkpointHierarchyEntry, type HierarchyHistoryTicket } from './app/hierarchyHistory';
import { createHierarchySession, type HierarchyHistory } from './features/editor/useHierarchyNavigation';
import { SheetEditError, type SheetEditScope } from './store/hierarchyEditing';
import { canonicalJsonBytes } from './app/canonicalJsonBytes';
const LazyEditorView = lazy(() => import('./features/editor/EditorView').then(module => ({ default: module.EditorView })));
const LazyMetricsView = lazy(() => import('./features/metrics/MetricsView').then(module => ({ default: module.MetricsView })));
const RouteLoading = () => <div className="notice" role="status">Открывается раздел…</div>;
const EditorView = (props: ComponentProps<typeof LazyEditorView>) => <Suspense fallback={<RouteLoading />}><LazyEditorView {...props} /></Suspense>;
const MetricsView = (props: ComponentProps<typeof LazyMetricsView>) => <Suspense fallback={<RouteLoading />}><LazyMetricsView {...props} /></Suspense>;
function route(){const p=new URLSearchParams(location.hash.slice(1));return{project:p.get('project'),sheet:p.get('sheet'),view:p.get('view')??'projects',tab:(p.get('tab')??'summary') as MetricsTab};}
type AppViewport = { x: number; y: number; scale: number };
const viewportKey=(sheetId:string,view:'editor'|'vsm')=>`${sheetId}:${view}`;
type SpotlightOrigin = {
  projectId: string;
  sheetId: string;
  tab: MetricsTab;
  analysisSection?: AnalysisSection;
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
const IMPORT_CANCELLED = Symbol('cancelled-import-context');
export function App({stores,onDraftValidityChange,onReloadSafetyChange}:{stores:ClientStores;onDraftValidityChange?:(valid:boolean)=>void;onReloadSafetyChange?:(safe:boolean)=>void}){const auth=stores.useAuthStore();const state=stores.useProjectStore();const [nav,setNav]=useState(route),[selection,setSelection]=useState<string[]>([]),[dialog,setDialog]=useState<'shift'|'finance'|'project'|'about'|'templates'|'sheet'|'team'|'sync'|'snapshots'|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[invalidDrafts,setInvalidDrafts]=useState<Set<string>>(()=>new Set()),[sheetName,setSheetName]=useState(''),[initialLoss,setInitialLoss]=useState<string|undefined>(),[viewports,setViewports]=useState<Record<string,AppViewport>>({});const [metricsSlices,setMetricsSlices]=useState<Record<string,string>>({});const [spotlightOrigin,setSpotlightOrigin]=useState<SpotlightOrigin|null>(()=>historySpotlightOrigin());const spotlightOriginRef=useRef<SpotlightOrigin|null>(spotlightOrigin);const [spotlightRestore,setSpotlightRestore]=useState<SpotlightOrigin|null>(null);const input=useRef<HTMLInputElement>(null);const draftOwner=useMemo(()=>({hierarchy:createHierarchySession(),numeric:new Map<string,SharedNumericDraft>(),metrics:{numeric:new Map(),losses:new Map()} as MetricsDraftCache}),[auth.ownerKey]);const activeDraftOwner=useRef(draftOwner);activeDraftOwner.current=draftOwner;const numericDraftCache=draftOwner.numeric;const metricsDraftCache=draftOwner.metrics;const[localSnapshots,setLocalSnapshots]=useState<DraftRun[]>([]);const[copied,setCopied]=useState<{sheetId:string;id:string}|null>(null);const [checkerLevel,setCheckerLevel]=useState<ProcessSheet['viewLevel']>('stations');
 const [mapProblem,setMapProblem]=useState<(MapProblemContext & {ownerKey:string|null})|null>(null);
 const mapProblemContext=useRef(mapProblem);mapProblemContext.current=mapProblem;
 const [problemNotice,setProblemNotice]=useState('');
 const mapProblemGuard=useRef<MapProblemGuard|null>(null);
 const currentHash=useRef(location.hash);
 const [commandsOpen,setCommandsOpen]=useState(false);
 const [edgeDesign,setEdgeDesign]=useState<'animated'|'colored'|'classic'>(()=>{try{const saved=localStorage.getItem('pf_edge_design');return saved==='colored'||saved==='classic'||saved==='animated'?saved:'animated';}catch{return 'animated';}});
 const changeEdgeDesign=(next:'animated'|'colored'|'classic')=>{setEdgeDesign(next);try{localStorage.setItem('pf_edge_design',next);}catch{}};
 const importSession=useRef(0);
 useEffect(()=>{
  const unsubscribe=stores.useProjectStore.subscribe((next,previous)=>{
   // Observe even a batched owner ABA or same-owner initialize without exposing store internals.
   if(next.ownerKey!==previous.ownerKey||next.loading&&(!previous.loading||next.projects!==previous.projects))importSession.current+=1;
  });
  return()=>{importSession.current+=1;unsubscribe();};
 },[stores]);
 const navigationIndex=useRef(typeof history.state?.pfNavigationIndex==='number'?history.state.pfNavigationIndex:0);
 const ownerKeyRef=useRef(auth.ownerKey);
 const registerMapProblemGuard=useCallback((guard:MapProblemGuard|null)=>{mapProblemGuard.current=guard;},[]);
 const transition=useCallback((action:()=>void)=>{if(mapProblemGuard.current)mapProblemGuard.current(()=>{mapProblemGuard.current=null;setMapProblem(null);action();});else action();},[]);
 const [hierarchyTraversal,setHierarchyTraversal]=useState(false);
 const hierarchyPresenter=useRef<{ticket:HierarchyHistoryTicket;get:()=>HierarchyHistory|null}|null>(null);
 const checkpointHierarchy=useRef(()=>{});
 const editorCommands=useRef<{remove:()=>void;flat?:(level:ProcessSheet['viewLevel'])=>void;insert?:(kind:ElementKind)=>void}|null>(null);
 const registerEditorCommands=useCallback((commands:{remove:()=>void;flat?:(level:ProcessSheet['viewLevel'])=>void;insert?:(kind:ElementKind)=>void}|null)=>{editorCommands.current=commands;},[]);
 const selected=selection.at(-1)??null;
 const setSelected=useCallback((id:string|null,additive=false)=>transition(()=>setSelection(before=>id===null?[]:additive?(before.includes(id)?before.filter(item=>item!==id):[...before,id]):[id])),[transition]);
 useEffect(()=>{if(ownerKeyRef.current===auth.ownerKey)return;ownerKeyRef.current=auth.ownerKey;setPendingLocalActions(0);mapProblemGuard.current=null;setMapProblem(null);setDialog(null);setSelection([]);setNotice('');setProblemNotice('');setInvalidDrafts(new Set());setUnsafeReloadScopes(new Set());setLocalSnapshots([]);setCopied(null);setViewports({});setMetricsSlices({});spotlightOriginRef.current=null;setSpotlightOrigin(null);setSpotlightRestore(null);},[auth.ownerKey]);
 const project=state.projects[nav.project??''];const sheet=project?.sheets.find(s=>s.id===nav.sheet)??project?.sheets.find(s=>s.id===project.activeSheetId)??project?.sheets[0];
 const hierarchyRecovery=useMemo(()=>project?.sheets.map(item=>({sheet:item,validation:validateHierarchy(item)})).find(item=>!item.validation.isValid),[project]);
 const readOnly=auth.user?.role==='checker'||!!hierarchyRecovery;
 const activeDraftPrefix=project&&sheet?`${project.id}:${sheet.id}:`:null;
 const activeNumericDirty=!!activeDraftPrefix&&[...numericDraftCache,...metricsDraftCache.numeric].some(([id,draft])=>id.startsWith(activeDraftPrefix)&&draft.dirty);
 const draftValid=!activeDraftPrefix||(!activeNumericDirty&&![...invalidDrafts].some(id=>id.startsWith(activeDraftPrefix)));
 const snapshotContext=useMemo(()=>({projectId:project?.id,sheetId:sheet?.id}),[draftOwner,project?.id,sheet?.id]);
 const activeSnapshotContext=useRef(snapshotContext);activeSnapshotContext.current=snapshotContext;
 const snapshotDraftValid=useRef(draftValid);snapshotDraftValid.current=draftValid;
 const editScope=useMemo(()=>project&&sheet?state.captureSheetEdit(project.id,sheet.id):undefined,[project,sheet,state.captureSheetEdit]);
 const hierarchyScopeKey=JSON.stringify([auth.ownerKey,editScope?.generation??0,project?.id??'',sheet?.id??'']);
 const entryHash=currentHash.current,entryIndex=navigationIndex.current;
 const hierarchyEntryTicket=useMemo(()=>({scope:hierarchyScopeKey,index:entryIndex,hash:entryHash}),[hierarchyScopeKey,entryIndex,entryHash]);
 const registerHierarchyPresentation=useCallback((get:(()=>HierarchyHistory|null)|null)=>{
  if(get)hierarchyPresenter.current={ticket:hierarchyEntryTicket,get};
  else if(hierarchyPresenter.current?.ticket===hierarchyEntryTicket)hierarchyPresenter.current=null;
 },[hierarchyEntryTicket]);
 const persistHierarchy=(ticket:HierarchyHistoryTicket,value:HierarchyHistory)=>{
  if(ticket.scope!==hierarchyScopeKey||activeDraftOwner.current!==draftOwner||activeSnapshotContext.current!==snapshotContext||stores.useAuthStore.getState().ownerKey!==auth.ownerKey||!project||!sheet)return;
  try{const current=stores.useProjectStore.getState().captureSheetEdit(project.id,sheet.id);if(current.ownerKey!==auth.ownerKey||current.generation!==editScope?.generation)return;}catch{return;}
  checkpointHierarchyEntry(ticket,value);
 };
 checkpointHierarchy.current=()=>{const current=hierarchyPresenter.current,value=current?.get();if(current&&value)persistHierarchy(current.ticket,value);};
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
 const navigate=(patch:Partial<ReturnType<typeof route>>)=>transition(()=>{
  checkpointHierarchy.current();setHierarchyTraversal(false);const next={...nav,...patch};
  const nextOrigin=next.view==='editor'?spotlightOriginRef.current:null;
  const params=new URLSearchParams();Object.entries(next).forEach(([key,value])=>{if(value)params.set(key,value);});const hash='#'+params.toString();
  if(hash!==currentHash.current){navigationIndex.current+=1;history.pushState({...history.state,pfNavigationIndex:navigationIndex.current,pfSpotlightOrigin:nextOrigin},'',hash);currentHash.current=hash;}
  if(next.view!=='editor'&&spotlightOriginRef.current){spotlightOriginRef.current=null;setSpotlightOrigin(null);setSpotlightRestore(null);}setNav(next);
 });

 useEffect(()=>{
  history.replaceState({...history.state,pfNavigationIndex:navigationIndex.current},'');
  let restoring: {delta:number;hash:string;index:number}|null=null;
  const change=()=>{
   const nextHash=location.hash;
   let nextIndex=typeof history.state?.pfNavigationIndex==='number'?history.state.pfNavigationIndex:navigationIndex.current+1;
   if(restoring){
    if(nextHash!==restoring.hash||nextIndex!==restoring.index)return;
    const {delta}=restoring;restoring=null;
    transition(()=>{checkpointHierarchy.current();history.go(-delta);});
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
   navigationIndex.current=nextIndex;currentHash.current=nextHash;setHierarchyTraversal(true);setNav(nextRoute);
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
 const create=async(name='Новый процесс')=>{if(readOnly)throw new Error('Редактирование недоступно в режиме просмотра.');if(auth.status!=='guest')requireServer();const doc=auth.status==='guest'?createDefaultProject(crypto.randomUUID(),'guest',name,new Date().toISOString()):await stores.api.createProject(name);await open(doc);};
 useEffect(()=>{if(!nav.project||project||state.loading||!auth.ownerKey)return;if(auth.status==='authenticated')void stores.api.getProject(nav.project).then(open).catch(e=>setError(e.message));},[nav.project,auth.ownerKey,state.loading]);
 const edit=(fn:(s:ProcessSheet)=>void,scope?:SheetEditScope):Promise<void>=>trackLocalAction(async()=>{if(!project||!sheet||readOnly)throw new Error('Редактирование недоступно в режиме просмотра.');try{await stores.useProjectStore.getState().editSheet(project.id,sheet.id,current=>{const level=current.viewLevel;fn(current);if(transientStepSpotlight&&current.viewLevel!==level)throw SPOTLIGHT_VIEW_LEVEL_CHANGE;},scope);}catch(error){if(error===SPOTLIGHT_VIEW_LEVEL_CHANGE){setNotice('Режим детализации временный до возврата из подсветки.');return;}throw error;}setNotice('Изменения сохранены локально.');});
 const copy=()=>{if(selected&&sheet){if(sheet.hierarchy?.containers.some(c=>c.id===selected)){setNotice('Копирование контейнера недоступно. Выберите производственный объект.');return;}setCopied({sheetId:sheet.id,id:selected});setNotice('Объект скопирован.');}};
 const paste=()=>{if(!copied||!sheet||copied.sheetId!==sheet.id||readOnly)return;if(sheet.hierarchy?.containers.some(c=>c.id===selected)){setNotice('Вставка в контейнер через ярлык недоступна.');return;}const id=crypto.randomUUID(),scope=editScope;run(async()=>{await edit(s=>{duplicateSelection(s,copied.id,id);},scope);if(activeDraftOwner.current===draftOwner)setSelected(id);});};
 const deleteSelected=()=>{if(!selection.length||readOnly)return;editorCommands.current?.remove();};
 useEffect(()=>{
  const onHistoryKey=(event:KeyboardEvent)=>{
   if(!(event.ctrlKey||event.metaKey)||event.altKey||readOnly||!project||!sheet||nav.view==='vsm')return;
   if(document.querySelector('dialog[open]'))return;
   const target=event.target;
   if(target instanceof Element&&target.closest('input:not([type="checkbox"]):not([type="radio"]),textarea,[contenteditable]'))return;
   const isZ=event.code==='KeyZ'||event.key.toLowerCase()==='z'||event.key.toLowerCase()==='я';
   const isY=event.code==='KeyY'||event.key.toLowerCase()==='y'||event.key.toLowerCase()==='н';
   if(isZ){event.preventDefault();event.stopImmediatePropagation();if(event.shiftKey)run(()=>state.redo(project.id,sheet.id));else run(()=>state.undo(project.id,sheet.id));}
   else if(isY){event.preventDefault();event.stopImmediatePropagation();run(()=>state.redo(project.id,sheet.id));}
  };
  window.addEventListener('keydown',onHistoryKey);
  return()=>window.removeEventListener('keydown',onHistoryKey);
 },[readOnly,project,sheet,nav.view,state]);
 const sheetChange=(id:string)=>transition(()=>{navigate({sheet:id});setSelected(null);resetDrafts();if(!readOnly&&project)run(()=>stores.useProjectStore.getState().setActiveSheet(project.id,id));});
 const exportJson=()=>{if(!project)return;const data=structuredClone(project);delete data.syncMetadata;const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`${project.name.replace(/[^\p{L}\p{N}_-]/gu,'_')}.json`;a.click();URL.revokeObjectURL(url);};
 const importFile=async(file:File)=>{
  const initial=stores.useProjectStore.getState(),owner=stores.useAuthStore.getState().ownerKey,session=importSession.current;
  const sourceHash=location.hash,sourceIndex=navigationIndex.current,sourceProjectId=initial.activeProjectId;
  const sourceProject=sourceProjectId?initial.projects[sourceProjectId]:undefined,sourceSheet=sourceProject?.sheets.find(item=>item.id===sourceProject.activeSheetId)??sourceProject?.sheets[0];
  const sourceScope=sourceProject&&sourceSheet?initial.captureSheetEdit(sourceProject.id,sourceSheet.id):undefined;
  const guest=auth.status==='guest';
  const requireImportContext=(expectedProjectId=sourceProjectId)=>{
   const current=stores.useProjectStore.getState(),currentAuth=stores.useAuthStore.getState();
   if(importSession.current!==session||stores.useAuthStore.getState().ownerKey!==owner||current.ownerKey!==owner||current.activeProjectId!==expectedProjectId||location.hash!==sourceHash||navigationIndex.current!==sourceIndex)throw IMPORT_CANCELLED;
   if(sourceScope){try{const latest=current.captureSheetEdit(sourceScope.projectId,sourceScope.sheetId);if(latest.generation!==sourceScope.generation||latest.ownerKey!==sourceScope.ownerKey)throw IMPORT_CANCELLED;}catch{throw IMPORT_CANCELLED;}}
   if(currentAuth.user?.role==='checker')throw new Error('Редактирование недоступно в режиме просмотра.');
   if(!guest)requireServer();
  };
  try{
  if(readOnly)throw new Error('Редактирование недоступно в режиме просмотра.');if(auth.status!=='guest')requireServer();
  if(file.size>10*1024*1024)throw new Error('Файл JSON больше 10 МБ.');
  const text=await file.text();requireImportContext();
  const migration=migrateProjectDocument(JSON.parse(text)),doc=migration.document;
  if(!doc.sheets.length||doc.sheets.length>30)throw new Error('Проект должен содержать от 1 до 30 листов.');
  for(const item of doc.sheets){
   const validation=validateHierarchy(item);
   if(!validation.isValid)throw new Error(`Некорректная иерархия листа «${item.name}»: ${validation.diagnostics[0]?.messageRu??'Проверьте структуру.'}`);
  }
  if(guest){doc.id=crypto.randomUUID();doc.teamId='guest';doc.version=1;doc.updatedAt=new Date().toISOString();delete doc.syncMetadata;}
  if(canonicalJsonBytes(doc)>2_000_000)throw new Error('Документ JSON превышает допустимый размер 2 000 000 байт.');
  doc.sheets.forEach(item=>analyzeSheet(item));
  requireImportContext();
  const imported=guest?doc:await stores.api.createProject(doc.name,doc);requireImportContext();
  await stores.useProjectStore.getState().openProject(imported);requireImportContext(imported.id);
  navigate({project:imported.id,sheet:imported.activeSheetId,view:'editor'});setSelected(null);resetDrafts();
  setNotice('JSON импортирован. Проверьте диагностику схемы.');
  }catch(caught){if(caught!==IMPORT_CANCELLED)throw caught;}
 };

 const logout=()=>{localStorage.removeItem('pf_guest');run(async()=>{await auth.logout();navigate({view:'projects',project:null,sheet:null});});};
 const addSheet=async(s=createEmptySheet(crypto.randomUUID(),`Лист ${(project?.sheets.length??0)+1}`))=>{if(!project)return;await stores.useProjectStore.getState().addSheet(project.id,s);sheetChange(s.id);};
 const focus=(id:string,targetSheetId=sheet?.id)=>{
  const targetSheet=project?.sheets.find(item=>item.id===targetSheetId);
  if(!targetSheet)return;
  const obj=targetSheet.nodes.find(n=>n.id===id)??targetSheet.groups.find(n=>n.id===id);
  const defaultSpotlightViewport=obj?{x:100-obj.x,y:120-obj.y,scale:1}:viewports[viewportKey(targetSheet.id,'editor')]??viewports[targetSheet.id]??{x:20,y:20,scale:1};
  if(nav.view==='metrics'&&project&&sheet){
   const active=document.activeElement;
   const origin:SpotlightOrigin={projectId:project.id,sheetId:sheet.id,targetSheetId:targetSheet.id,tab:nav.tab,slice:metricsSlices[`${project.id}:${sheet.id}`]??'',scrollY:window.scrollY,viewport:viewports[viewportKey(sheet.id,'editor')]??viewports[sheet.id]??{x:20,y:20,scale:1},spotlightViewport:defaultSpotlightViewport,focusKey:active instanceof HTMLElement?active.dataset.spotlightOrigin??null:null,targetId:id};
   spotlightOriginRef.current=origin;setSpotlightOrigin(origin);
  }
  setSelected(id);navigate({view:'editor',sheet:targetSheet.id});
  if(obj)setViewports(v=>({...v,[viewportKey(targetSheet.id,'editor')]:defaultSpotlightViewport}));
 };
 const returnFromSpotlight=()=>transition(()=>{
  checkpointHierarchy.current();
  const origin=spotlightOriginRef.current;if(!origin)return;
  const targetProject=stores.useProjectStore.getState().projects[origin.projectId];
  const targetSheet=targetProject?.sheets.find(item=>item.id===origin.sheetId);
  let nextRoute:ReturnType<typeof route>;
  if(targetProject&&targetSheet){
   const focusedSheet=targetProject.sheets.find(item=>item.id===(origin.targetSheetId??origin.sheetId));
   const targetExists=focusedSheet&&[...focusedSheet.nodes,...focusedSheet.groups,...focusedSheet.edges,...focusedSheet.stickies].some(item=>item.id===origin.targetId);
   if(!targetExists)setNotice('Выбранный объект удалён. Открыт исходный лист.');
   setMetricsSlices(values=>({...values,[`${origin.projectId}:${origin.sheetId}`]:origin.slice}));
   setViewports(values=>({...values,[viewportKey(origin.sheetId,'editor')]:origin.viewport}));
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
   setSelected(spotlightOrigin.targetId);setViewports(values=>({...values,[viewportKey(spotlightOrigin.targetSheetId??spotlightOrigin.sheetId,'editor')]:spotlightOrigin.spotlightViewport}));return;
  }
  const origin=spotlightRestore;
  if(!origin||nav.project!==origin.projectId||nav.sheet!==origin.sheetId||nav.view!=='metrics'||nav.tab!==origin.tab)return;
  setMetricsSlices(values=>({...values,[`${origin.projectId}:${origin.sheetId}`]:origin.slice}));
  setViewports(values=>({...values,[viewportKey(origin.sheetId,'editor')]:origin.viewport}));
  const restoreFocus=()=>{
   const heading=document.querySelector<HTMLElement>('[data-workspace-heading]');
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
 const requireSnapshotContext=(scope:SheetEditScope)=>{
  const current=stores.useProjectStore.getState().captureSheetEdit(scope.projectId,scope.sheetId);
  if(current.ownerKey!==scope.ownerKey||current.generation!==scope.generation||stores.useAuthStore.getState().ownerKey!==scope.ownerKey||activeSnapshotContext.current!==snapshotContext)
   throw new SheetEditError('STALE_SHEET_EDIT','Сессия или лист изменились. Повторите сохранение в текущем проекте.');
  if(!snapshotDraftValid.current)throw new Error('Завершите ввод перед сохранением снимка.');
  return current;
 };
 const saveLocalSnapshot=async()=>{
  if(!project||!sheet||!auth.ownerKey)throw new Error('Сначала откройте проект.');
  const initial=stores.useProjectStore.getState().captureSheetEdit(project.id,sheet.id);
  requireSnapshotContext(initial);
  await stores.useProjectStore.getState().waitForIdle();
  const scope=requireSnapshotContext(initial),actions=stores.useProjectStore.getState();
  const snapshot=await actions.readSheetSnapshot(scope);
  requireSnapshotContext(initial);
  await actions.saveDraftRun(scope,{id:crypto.randomUUID(),projectId:scope.projectId,sheetId:scope.sheetId,inputSnapshot:snapshot.sheet,analysis:compactAnalysisSnapshot(analyzeSheet(snapshot.sheet))},()=>{requireSnapshotContext(initial);return true;});
  requireSnapshotContext(initial);
  setNotice('Снимок расчёта сохранён локально. Серверная приёмка не выполнялась.');
 };
 const showLocalSnapshots=async()=>{
  if(!auth.ownerKey||!project||!sheet)return;
  const owner=auth.ownerKey,session=importSession.current,hash=location.hash,index=navigationIndex.current;
  const initial=stores.useProjectStore.getState(),activeProjectId=initial.activeProjectId;
  const scope=initial.captureSheetEdit(project.id,sheet.id);
  const snapshots=await stores.repository.listDraftRuns(owner);
  // Listing is read-only and remains available with numeric drafts. Only its
  // captured lifetime/scope controls whether the asynchronous result may open UI.
  const current=stores.useProjectStore.getState();
  if(importSession.current!==session||activeSnapshotContext.current!==snapshotContext||stores.useAuthStore.getState().ownerKey!==owner||current.ownerKey!==owner||current.activeProjectId!==activeProjectId||location.hash!==hash||navigationIndex.current!==index)return;
  try{const latest=current.captureSheetEdit(scope.projectId,scope.sheetId);if(latest.ownerKey!==scope.ownerKey||latest.generation!==scope.generation)return;}catch{return;}
  setLocalSnapshots(snapshots.filter(item=>item.projectId===scope.projectId));setDialog('snapshots');
 };
 const sync=()=>{requireServer();return stores.useProjectStore.getState().sync();};
 const saveRun=async()=>{requireServer();if(!project||!sheet)throw new Error('Сначала откройте лист.');const scope=stores.useProjectStore.getState().captureSheetEdit(project.id,sheet.id);requireSnapshotContext(scope);await sync();requireSnapshotContext(scope);const actions=stores.useProjectStore.getState(),latest=actions.projects[project.id];if(!latest||latest.syncMetadata?.syncState==='conflict'||actions.outbox.some(op=>op.projectId===project.id))throw new Error('Сначала синхронизируйте проект и разрешите конфликты.');const snapshot=await actions.readSheetSnapshot(scope);requireSnapshotContext(scope);requireServer();return stores.api.createRun(project.id,snapshot.sheet,analyzeSheet(snapshot.sheet,new Date().toISOString()),snapshot.projectVersion);};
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
  <div className="workspace-shell">
  <a className="ui-skip-link" href="#workspace-main" onClick={event=>{event.preventDefault();document.getElementById('workspace-main')?.focus();}}>К рабочей области</a>
  <header className="app-menu">
   <button className="brand-home" type="button" onClick={()=>navigate({view:'editor'})} title={`${project.name} — вернуться к схеме`} aria-label={`К схеме проекта ${project.name}`}><span className="brand-home__mark" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="2.2" y="2.2" width="5.2" height="5.2" rx="1" /><rect x="10.6" y="2.2" width="5.2" height="5.2" rx="1" /><rect x="2.2" y="10.6" width="5.2" height="5.2" rx="1" /><rect x="10.6" y="10.6" width="5.2" height="5.2" rx="1" /></svg></span><span className="brand-home__name">{project.name}</span></button>
   <button className="mobile-commands-toggle" type="button" aria-expanded={commandsOpen} aria-controls="app-commands" onClick={()=>setCommandsOpen(value=>!value)}>Команды</button>
   <nav id="app-commands" className={commandsOpen?'commands-open':''} aria-label="Главное меню">
    <Menu title="Файл">
     <button type="button" disabled={readOnly||(auth.status!=='guest'&&!canUseServer)} onClick={()=>run(()=>create())}>Новый проект</button>
     <button type="button" onClick={()=>navigate({view:'projects'})}>Мои проекты</button>
     <button type="button" onClick={()=>setDialog('templates')}>Открыть шаблон</button>
     <button type="button" onClick={()=>setDialog('project')}>Настройки проекта</button>
     <hr />
     <button type="button" disabled={readOnly||(auth.status!=='guest'&&!canUseServer)} onClick={()=>input.current?.click()}>Импорт JSON</button>
     <button type="button" onClick={exportJson}>Экспорт JSON</button>
     <button type="button" disabled={!draftValid||!!hierarchyRecovery} onClick={()=>run(saveLocalSnapshot)}>Сохранить снимок локально</button>
     <button type="button" onClick={()=>run(showLocalSnapshots)}>Локальные снимки</button>
     <button type="button" onClick={()=>window.print()}>Экспорт схемы и отчёта в PDF</button>
    </Menu>
    <Menu title="Правка">
     <button type="button" disabled={readOnly||nav.view==='vsm'} onClick={()=>run(()=>state.undo(project.id,sheet.id))}>Отменить</button>
     <button type="button" disabled={readOnly||nav.view==='vsm'} onClick={()=>run(()=>state.redo(project.id,sheet.id))}>Повторить</button>
     <button type="button" disabled={!selected} onClick={copy}>Копировать</button>
     <button type="button" disabled={readOnly||nav.view==='vsm'||!copied||copied.sheetId!==sheet.id} onClick={paste}>Вставить</button>
     <button type="button" disabled={readOnly||!selected||nav.view==='metrics'||nav.view==='vsm'} onClick={deleteSelected}>Удалить</button>
    </Menu>
    <Menu title="Вставка">{Object.entries(labels).map(([kind,label])=><button type="button" key={kind} disabled={readOnly||nav.view==='vsm'} onClick={()=>editorCommands.current?.insert?.(kind as ElementKind)}>{label}</button>)}</Menu>
    <Menu title="Формат" className="ui-menu--cascade">
     <button type="button" disabled={readOnly||nav.view==='vsm'} onClick={()=>run(()=>edit(current=>{[...current.nodes,...current.groups,...current.stickies].forEach(object=>{object.x=Math.round(object.x/20)*20;object.y=Math.round(object.y/20)*20;});}))}>Выровнять по сетке 20 px</button>
     <button type="button" disabled={nav.view==='metrics'||transientStepSpotlight} onClick={()=>editorCommands.current?.flat?.(sheet.viewLevel==='stations'?'steps':'stations')}>Столы ↔ Шаги</button>
     <button type="button" onClick={()=>setViewports(value=>({...value,[viewportKey(sheet.id,nav.view==='vsm'?'vsm':'editor')]:{x:0,y:0,scale:1}}))}>Масштаб 100%</button>
     <hr />
     <div className="ui-submenu">
      <button type="button" className="ui-submenu__trigger" aria-haspopup="menu"><span>Дизайн путей</span><span className="ui-submenu__arrow" aria-hidden="true">▸</span></button>
      <div className="ui-submenu__flyout" role="menu" aria-label="Дизайн путей">
       <button type="button" role="menuitemradio" aria-checked={edgeDesign==='animated'} onClick={()=>changeEdgeDesign('animated')}><span className="ui-submenu__check" aria-hidden="true">{edgeDesign==='animated'?'✓':''}</span><span>Цвет и анимация</span></button>
       <button type="button" role="menuitemradio" aria-checked={edgeDesign==='colored'} onClick={()=>changeEdgeDesign('colored')}><span className="ui-submenu__check" aria-hidden="true">{edgeDesign==='colored'?'✓':''}</span><span>Только цвет</span></button>
       <button type="button" role="menuitemradio" aria-checked={edgeDesign==='classic'} onClick={()=>changeEdgeDesign('classic')}><span className="ui-submenu__check" aria-hidden="true">{edgeDesign==='classic'?'✓':''}</span><span>Классический</span></button>
      </div>
     </div>
    </Menu>
    <button type="button" className={nav.view==='metrics'?'menu-active':''} onClick={()=>navigate({view:'metrics'})}>Метрики</button>
    <Menu title="Параметры">
     <button type="button" onClick={()=>setDialog('shift')}>Параметры смены и такта</button>
     <button type="button" onClick={()=>setDialog('finance')}>Финансовая модель и ставки</button>
    </Menu>
    <button type="button" onClick={()=>setDialog('about')}>О программе</button>
   </nav>
   <div className="menu-right">
    <div className="quick-history-group" role="group" aria-label="Быстрая история">
     <button type="button" className="ui-button--icon quick-history-btn" disabled={readOnly||nav.view==='vsm'} aria-label="Быстрая отмена (Ctrl+Z)" title="Отменить (Ctrl+Z)" onClick={()=>run(()=>state.undo(project.id,sheet.id))}>↶</button>
     <button type="button" className="ui-button--icon quick-history-btn" disabled={readOnly||nav.view==='vsm'} aria-label="Быстрый повтор (Ctrl+Shift+Z)" title="Повторить (Ctrl+Shift+Z)" onClick={()=>run(()=>state.redo(project.id,sheet.id))}>↷</button>
    </div>
    {syncState==='conflict'&&<button type="button" className="status warning" onClick={()=>setDialog('sync')}>Конфликт версий</button>}
    {auth.user?.role==='leader'&&<button type="button" disabled={!canUseServer} onClick={()=>setDialog('team')}>Команда</button>}
    <button type="button" onClick={logout}>Выйти</button>
   </div>
  </header>
  {nav.view==='editor'&&spotlightOrigin&&<div className="notice spotlight-return-bar"><button type="button" className="ui-button--primary" onClick={returnFromSpotlight}>{spotlightOrigin.tab==='losses'?'← Вернуться к 8D':'← Вернуться в Метрики'}</button></div>}
  {hierarchyRecovery?<div className="global-error" role="alert"><p>Иерархия листа «{hierarchyRecovery.sheet.name}» некорректна. Доступен просмотр для восстановления; редактирование и новые снимки недоступны.</p><p>{hierarchyRecovery.validation.diagnostics[0]?.messageRu}</p><button type="button" onClick={exportJson}>Экспорт исходного JSON</button></div>:readOnly&&<div className="notice">Только просмотр и приёмка. Редактирование доступно другим ролям команды.</div>}
  {problemNotice&&<p className="map-problem-save-notice" role="status">{problemNotice}</p>}
  <div className="sheetbar">
   <div className="sheet-tabs" role="tablist" aria-label="Листы проекта">{project.sheets.map((item,index)=><button type="button" key={item.id} role="tab" aria-selected={item.id===sheet.id} data-baseline={project.sheets.length>1&&item.id===project.compareBaselineSheetId?'true':undefined} title={project.sheets.length>1&&item.id===project.compareBaselineSheetId?`${item.name} (базовый лист «Было»)`:item.name} tabIndex={item.id===sheet.id?0:-1} onKeyDown={event=>{
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();
    const target=event.key==='Home'?0:event.key==='End'?project.sheets.length-1:(index+(event.key==='ArrowRight'?1:-1)+project.sheets.length)%project.sheets.length;
    sheetChange(project.sheets[target]!.id);(event.currentTarget.parentElement?.children[target] as HTMLButtonElement|undefined)?.focus();
   }} onClick={()=>sheetChange(item.id)}>{item.name}</button>)}</div>
   <button type="button" className="sheetbar-action-btn" disabled={readOnly||project.sheets.length>=30} onClick={()=>run(()=>addSheet())}>+ Новый лист</button>
   <button type="button" className="sheetbar-action-btn" onClick={()=>{setSheetName(sheet.name);setDialog('sheet');}}>Действия листа</button>
   {!draftValid&&<span className="status warning sheetbar-draft-pill" role="status" title="Нажмите Enter или завершите поле для пересчёта показателей">Есть незавершённый ввод</span>}
   <div className="segmented workspace-mode-switcher" role="group" aria-label="Режим рабочей области">
    <button type="button" aria-pressed={nav.view==='editor'} onClick={()=>navigate({view:'editor'})}>Схема</button>
    <button type="button" aria-pressed={nav.view==='vsm'} onClick={()=>navigate({view:'vsm'})}>КПСЦ</button>
    <button type="button" aria-pressed={nav.view==='metrics'} onClick={()=>navigate({view:'metrics'})}>Метрики и 8D</button>
   </div>
  </div>
  <main id="workspace-main" className="workspace-main" tabIndex={-1} aria-label={nav.view==='metrics'?'Метрики и Инфоцентр':'Редактор листа'}>
  {nav.view==='metrics'?<MetricsView
   draftCache={metricsDraftCache} project={project} sheet={sheet} analysis={analysis} analyses={analyses} readOnly={readOnly} recoveryReadOnly={!!hierarchyRecovery}
   role={auth.user?.role??'guest'} online={canUseServer} api={stores.api}
   activeSlice={metricsSlices[`${project.id}:${sheet.id}`]??''}
   onSliceChange={slice=>setMetricsSlices(values=>({...values,[`${project.id}:${sheet.id}`]:slice}))}
   onEdit={edit} editScope={editScope} onSheetChange={sheetChange} onBack={()=>navigate({view:'editor'})} onFocus={focus}
   onSaveLoss={loss=>trackLocalAction(()=>state.saveLoss(project.id,loss))} onDeleteLoss={id=>trackLocalAction(()=>state.deleteLoss(project.id,id))}
   onAddSheet={newSheet=>trackLocalAction(()=>addSheet(newSheet))}
   onSetBaseline={id=>readOnly?Promise.reject(new Error('Редактирование недоступно в режиме просмотра.')):trackLocalAction(()=>state.setCompareBaselineSheet(project.id,id))}
   onSync={sync} onSaveRun={saveRun} initialLossId={initialLoss} activeTab={nav.tab} onTabChange={tab=>navigate({tab})} onOpenSheetSettings={section=>setDialog(section)}
   onDraftValidityChange={reportMetricsDraft} onReloadSafetyChange={reportReloadSafety}
  />:<EditorView
   key={JSON.stringify([auth.ownerKey,editScope?.generation,project.id,sheet.id])}
   hierarchyEntryTicket={hierarchyEntryTicket} onHierarchyPresentation={value=>persistHierarchy(hierarchyEntryTicket,value)} onHierarchyTransition={transition} registerHierarchyPresentation={registerHierarchyPresentation}
   historyTraversal={hierarchyTraversal} editScope={editScope} hierarchyCache={draftOwner.hierarchy} onReloadSafety={reportReloadSafety} registerCommands={registerEditorCommands}
   onHierarchyHistory={(previous:HierarchyHistory,next:HierarchyHistory)=>transition(()=>{checkpointHierarchy.current();history.replaceState({...history.state,pfHierarchy:previous},'');navigationIndex.current+=1;history.pushState({...history.state,pfHierarchy:next,pfNavigationIndex:navigationIndex.current},'');})}
   onHierarchyApply={(scope,intent,confirmed)=>trackLocalAction(async()=>{if(readOnly)throw new Error('Режим просмотра');const result=await stores.useProjectStore.getState().applyHierarchyCommand(scope,intent,confirmed);if(activeDraftOwner.current===draftOwner&&(result.status==='ready'||result.status==='noop'))setNotice('Сохранено локально · ожидает синхронизации.');return result;})}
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
   onViewChange={mode=>navigate({view:mode})} onMetrics={(tab='summary')=>navigate({view:'metrics',tab})} onOpenSettings={section=>setDialog(section)} onDraft={reportDraft} edgeDesign={edgeDesign}
   viewport={viewports[viewportKey(sheet.id,nav.view==='vsm'?'vsm':'editor')]??(nav.view==='editor'?viewports[sheet.id]:undefined)??{x:20,y:20,scale:1}} onViewport={value=>setViewports(before=>({...before,[viewportKey(sheet.id,nav.view==='vsm'?'vsm':'editor')]:value}))}
  />}
  </main>
  </div>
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
