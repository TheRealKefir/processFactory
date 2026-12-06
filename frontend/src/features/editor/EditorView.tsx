import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import type { LossCase8D, ProcessSheet, SheetAnalysisResult, TransportMethod } from '../../types/domain';
import type { EditorMode } from '../../types/workspaceUi';
import { collectMapProblems } from './mapProblems';
import { Canvas } from './Canvas';
import { BufferPlayback, useBufferPlayback } from './BufferPlayback';
import { Inspector } from './Inspector';
import { NumericDraftProvider,type SharedNumericDraft } from '../../components/NumericField';
import { WorkspaceMenu } from '../../app/WorkspaceMenu';
import { addElement, applyPhysicalDelete, connectElements, labels, type ElementKind } from './model';
import { validateHierarchy } from '../../hierarchy/validation';
import type { HierarchyIntent, HierarchyCommandResult } from '../../hierarchy/types';
import type { SheetEditScope } from '../../store/hierarchyEditing';
import { HierarchyDialog, type HierarchyRequest } from './HierarchyDialog';
import { Dialog } from '../../components/Dialog';
import { HierarchyPanel } from './HierarchyPanel';
import { buildHierarchyView } from './hierarchyModel';
import type { HierarchyHistoryTicket } from '../../app/hierarchyHistory';
import { createHierarchySession, useHierarchyNavigation, type HierarchySessionCache, type HierarchyHistory } from './useHierarchyNavigation';
type EditorToolMode='select'|'pan'|'zoom'|'place'|'connect';
interface Props{onViewChange?:(mode:EditorMode)=>void;hierarchyEntryTicket?:HierarchyHistoryTicket;onHierarchyPresentation?:(value:HierarchyHistory)=>void;onHierarchyTransition?:(commit:()=>void)=>void;registerHierarchyPresentation?:(get:(()=>HierarchyHistory|null)|null)=>void;historyTraversal?:boolean;editScope?:SheetEditScope;hierarchyCache?:HierarchySessionCache;onHierarchyHistory?:(previous:HierarchyHistory,next:HierarchyHistory)=>void;onHierarchyApply?:(scope:SheetEditScope,intent:HierarchyIntent,confirmed?:readonly string[])=>Promise<HierarchyCommandResult>;onReloadSafety?:(scope:string,safe:boolean)=>void;registerCommands?:(commands:{remove:()=>void;flat?:(level:ProcessSheet['viewLevel'])=>void;insert?:(kind:ElementKind)=>void}|null)=>void;ownerKey?:string|null;projectId?:string;draftStale?:boolean;losses?:LossCase8D[];onOpenLoss?:(id:string)=>void;numericDraftCache:Map<string,SharedNumericDraft>;numericDraftScope:string;sheet:ProcessSheet;availableSheets:ProcessSheet[];onLevel:(level:ProcessSheet['viewLevel'])=>void;analysis:SheetAnalysisResult;readOnly:boolean;vsm:boolean;spotlight?:boolean;spotlightStepId?:string;selected:string|null;onSelect:(id:string|null,additive?:boolean)=>void;selectedIds:string[];onCopy:()=>void;onPaste:()=>void;canPaste:boolean;onSheetChange:(id:string)=>void;onEdit:(update:(s:ProcessSheet)=>void,scope?:SheetEditScope)=>Promise<void>;onUndo:()=>void;onRedo:()=>void;onLoss:(id:string)=>void;onMetrics:()=>void;onDraft:(valid:boolean,fieldId?:string)=>void;viewport:{x:number;y:number;scale:number};onViewport:(v:Props['viewport'])=>void;}
function useMobilePanels(){
 const [mobile,setMobile]=useState(()=>window.matchMedia?.('(max-width: 1099px)').matches??false);
 useEffect(()=>{const media=window.matchMedia?.('(max-width: 1099px)');if(!media)return;const change=()=>setMobile(media.matches);change();media.addEventListener('change',change);return()=>media.removeEventListener('change',change);},[]);
 return mobile;
}
function ScopedEditorView(props:Props){
 const {sheet,analysis,vsm,selected,onSelect:select,onEdit,onDraft}=props;
 const mobile=useMobilePanels();
 const [catalog,setCatalog]=useState(false);
 const [inspectSelection,setInspectSelection]=useState(true),[inspector,setInspector]=useState(false),[palette,setPalette]=useState(false),[grid,setGrid]=useState(true),[error,setError]=useState(''),[showDiagnostics,setShowDiagnostics]=useState(false),[problemFocus,setProblemFocus]=useState(0);
 const [toolMode,setToolMode]=useState<EditorToolMode>('select'),[placementKind,setPlacementKind]=useState<ElementKind|null>(null),[placementStation,setPlacementStation]=useState<string|undefined>(),[stepTargetOpen,setStepTargetOpen]=useState(false),[stepTarget,setStepTarget]=useState(''),[paletteSearch,setPaletteSearch]=useState(''),[railMoreOpen,setRailMoreOpen]=useState(false),[transportMethod,setTransportMethod]=useState<TransportMethod>('Вручную');
 const readOnly=props.readOnly||!validateHierarchy(sheet).isValid;
 const localSession=useMemo(createHierarchySession,[]),session=props.hierarchyCache??localSession;
 const hierarchyScope=JSON.stringify([props.ownerKey??null,props.editScope?.generation??0,props.projectId??'',sheet.id]);
 const inspectorPanel=useRef<HTMLDivElement>(null),editorArea=useRef<HTMLDivElement>(null);
 const returnFocus=useRef<HTMLElement|null>(null),flowReturn=useRef<{scope:string;trigger:HTMLButtonElement}|null>(null);
 const navigation=useHierarchyNavigation({scope:hierarchyScope,sheet,cache:session,selectedIds:props.selectedIds,viewport:props.viewport,onSelect:select,onRestore:()=>{setInspectSelection(false);setInspector(false);if(mobile)setPalette(false);},onViewport:props.onViewport,onHistory:props.onHierarchyHistory,spotlightId:props.spotlightStepId,projectId:props.projectId,historyTraversal:props.historyTraversal,entryTicket:props.hierarchyEntryTicket,onPresentation:props.onHierarchyPresentation,onTransition:props.onHierarchyTransition});
 useLayoutEffect(()=>{props.registerHierarchyPresentation?.(navigation.getPresentation);return()=>props.registerHierarchyPresentation?.(null);},[props.registerHierarchyPresentation,navigation.getPresentation]);
 const hierarchyView=useMemo(()=>buildHierarchyView(sheet,navigation.focus),[sheet,navigation.focus]);
 const hierarchyDrafts=useMemo(()=>{let cache=session.drafts.get(hierarchyScope);if(!cache){cache=new Map();session.drafts.set(hierarchyScope,cache);}return cache;},[session,hierarchyScope]);
 const [hierarchyRequest,setHierarchyRequest]=useState<HierarchyRequest|null>(null);
 const selectedContainer=sheet.hierarchy?.containers.find(c=>c.id===selected),selectedGroup=sheet.groups.find(g=>g.id===selected);
 const selectedObject=selectedContainer??selectedGroup??sheet.nodes.find(n=>n.id===selected)??sheet.edges.find(n=>n.id===selected)??sheet.stickies.find(n=>n.id===selected);
 const selectedTitle=selectedObject?('title'in selectedObject?selectedObject.title:'text'in selectedObject?selectedObject.text:`Поток ${selectedObject.id}`):'';
 const activeScope=useRef(hierarchyScope);activeScope.current=hierarchyScope;
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const bufferViewer=useBufferPlayback(props),[bufferCount,setBufferCount]=useState({key:'',count:0});
 const reportBufferCount=useCallback((key:string,count:number)=>setBufferCount(current=>current.key===key&&current.count===count?current:{key,count}),[]);
 const spotlightStep=props.spotlightStepId?sheet.nodes.find(node=>node.id===props.spotlightStepId&&node.kind==='step'):undefined;
 const viewLevelOverride=spotlightStep&&sheet.viewLevel==='stations'?'steps':undefined;
 const displayedViewLevel=viewLevelOverride??sheet.viewLevel;
 const onSelect=(id:string|null,additive?:boolean)=>{setInspectSelection(true);if(additive===undefined)select(id);else select(id,additive);};
 const showInspector=()=>{returnFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;setInspectSelection(true);setPalette(false);setCatalog(false);bufferViewer.setOpen(false);setInspector(true);requestAnimationFrame(()=>{if(activeScope.current===hierarchyScope)inspectorPanel.current?.querySelector<HTMLElement>('input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[data-inspector-heading]')?.focus({preventScroll:true});});};
 const closeInspector=()=>{
  setInspector(false);setInspectSelection(false);const previous=flowReturn.current;flowReturn.current=null;
  if(previous?.scope===hierarchyScope){
   setCatalog(false);setPalette(true);
   requestAnimationFrame(()=>{if(mounted.current&&activeScope.current===hierarchyScope)(previous.trigger.isConnected?previous.trigger:navigation.heading.current)?.focus({preventScroll:true});});
  }else{returnFocus.current?.isConnected?returnFocus.current.focus({preventScroll:true}):navigation.heading.current?.focus({preventScroll:true});}
 };
 const changeNavigator=(open:boolean)=>{setPalette(open);if(mobile&&open){setCatalog(false);setInspector(false);bufferViewer.setOpen(false);}if(!open)navigation.heading.current?.focus({preventScroll:true});};
 const closePanels=()=>{setPalette(false);setCatalog(false);setInspector(false);};
 const leaveEditor=(action:()=>void)=>{closePanels();action();};
 const canEdit=readOnly||vsm;
 const act=(fn:(s:ProcessSheet)=>void)=>void onEdit(fn).catch(caught=>setError(caught instanceof Error?caught.message:'Не удалось сохранить изменение.'));
 const beginPlacement=(kind:ElementKind)=>{if(canEdit)return;const group=sheet.groups.find(item=>item.id===selected);if(kind==='step'&&!group){setStepTarget('');setStepTargetOpen(true);return;}setPlacementKind(kind);setPlacementStation(kind==='step'?group?.id:undefined);setToolMode('place');if(mobile){setCatalog(false);setPalette(false);setInspector(false);}};
 const createObject=(kind:ElementKind,point?:{x:number;y:number},stationId?:string)=>{if(canEdit)return;const id=crypto.randomUUID(),scope=hierarchyScope;void onEdit(s=>addElement(s,kind,id,stationId,point?.x,point?.y),props.editScope).then(()=>{if(mounted.current&&activeScope.current===scope){onSelect(id);setPlacementKind(null);setPlacementStation(undefined);setToolMode('select');showInspector();}}).catch(caught=>{if(mounted.current&&activeScope.current===scope)setError(caught instanceof Error?caught.message:'Не удалось добавить объект.');});};
 const placeAt=(point:{x:number;y:number})=>{if(placementKind)createObject(placementKind,point,placementStation);};
 const addStepTo=(stationId:string)=>{if(!sheet.groups.some(item=>item.id===stationId)||canEdit)return;setPlacementKind('step');setPlacementStation(stationId);setToolMode('place');if(mobile){setCatalog(false);setPalette(false);setInspector(false);}};
 const selectTool=(mode:EditorToolMode)=>{if(canEdit&&['place','connect'].includes(mode))return;setToolMode(mode);if(mode!=='place')setPlacementKind(null);if(mode==='select')setPlacementStation(undefined);};
 const confirmStepTarget=()=>{if(!sheet.groups.some(group=>group.id===stepTarget))return;setStepTargetOpen(false);setPlacementKind('step');setPlacementStation(stepTarget);setToolMode('place');if(mobile){setCatalog(false);setPalette(false);setInspector(false);}};
 useEffect(()=>{if(vsm&&(toolMode==='place'||toolMode==='connect')){setToolMode('select');setPlacementKind(null);setPlacementStation(undefined);}},[vsm,toolMode]);
 const remove=()=>{
  if(!selected||canEdit)return;const wrappers=props.selectedIds.filter(id=>sheet.hierarchy?.containers.some(c=>c.id===id));
  if(wrappers.length){if(props.selectedIds.length!==1){setError('Для расформирования выберите один контейнер.');return;}setHierarchyRequest({kind:'dissolve',containerId:wrappers[0]!});}
  else if(!sheet.hierarchy){if(!window.confirm('Удалить выбранный объект и связанные с ним связи? Действие можно отменить.'))return;const ids=[...props.selectedIds],scope=hierarchyScope;void onEdit(s=>applyPhysicalDelete(s,ids),props.editScope).then(()=>{if(mounted.current&&activeScope.current===scope)onSelect(null);}).catch(caught=>{if(mounted.current)setError(caught instanceof Error?caught.message:'Не удалось удалить объекты.');});}
  else setHierarchyRequest({kind:'physical_delete',ids:[...props.selectedIds]});
 };
 useEffect(()=>{props.registerCommands?.({remove,flat:chooseFlat,insert:beginPlacement});return()=>props.registerCommands?.(null);},[selected,canEdit,sheet,props.selectedIds]);
 const openFlow=(id:string,trigger:HTMLButtonElement)=>{flowReturn.current={scope:hierarchyScope,trigger};onSelect(id);showInspector();};
 useEffect(()=>{if(!problemFocus)return;const section=inspectorPanel.current?.querySelector<HTMLElement>('.map-problem-list');if(section instanceof HTMLDetailsElement)section.open=true;section?.focus({preventScroll:true});section?.scrollIntoView?.({block:'nearest'});},[problemFocus,selected]);
 useEffect(()=>{if(!props.spotlight||!selected)return;showInspector();},[props.spotlight,selected]);
 const copyReason=!selected?'Выберите объект':selectedContainer?'Копирование контейнера недоступно. Выберите производственный объект.':!sheet.groups.some(n=>n.id===selected)&&!sheet.nodes.some(n=>n.id===selected)&&!sheet.stickies.some(n=>n.id===selected)?'Копирование потока недоступно. Выберите производственный объект.':'';
 const pasteReason=canEdit?'Лист доступен только для просмотра.':selectedContainer?'Вставка в контейнер через ярлык недоступна.':!props.canPaste?'Сначала скопируйте объект на этом листе.':'';
 const copy=()=>{if(copyReason){setError(copyReason);return;}props.onCopy();};
 const paste=()=>{if(pasteReason){setError(pasteReason);return;}props.onPaste();};
 useEffect(()=>{const key=(event:KeyboardEvent)=>{
  if(document.querySelector('dialog[open]')||event.target instanceof Element&&event.target.closest('input,textarea,select,button,a,summary,[contenteditable], [role="tab"],[role="menu"],[role="menuitem"],[role="menuitemradio"],[role="listbox"],[role="option"],.ui-menu,.buffer-playback,.hierarchy-panel,.hierarchy-form'))return;
  if(event.key==='Escape'){if(toolMode!=='select'){event.preventDefault();selectTool('select');setPlacementKind(null);setPlacementStation(undefined);return;}if(palette||inspector||catalog){event.preventDefault();setPalette(false);setCatalog(false);closeInspector();}else onSelect(null);return;}
  const mod=event.ctrlKey||event.metaKey;
  if(!mod&&event.key.toLowerCase()==='v'){selectTool('select');return;}
  if(!mod&&event.key.toLowerCase()==='z'){selectTool('zoom');return;}
  if(mod&&event.key.toLowerCase()==='c'&&selected){event.preventDefault();copy();return;}
  if(canEdit)return;
  if(mod&&event.key.toLowerCase()==='z'){event.preventDefault();if(event.shiftKey)props.onRedo();else props.onUndo();}
  else if(mod&&event.key.toLowerCase()==='y'){event.preventDefault();props.onRedo();}
  else if((event.key==='Delete'||event.key==='Backspace')&&selected){event.preventDefault();remove();}
  else if(mod&&event.key.toLowerCase()==='v'){event.preventDefault();paste();}
  else if(selected&&!selectedContainer&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();const step=event.shiftKey?100:20;act(s=>{const dx=event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0,dy=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0;[...s.nodes,...s.groups,...s.stickies].filter(n=>props.selectedIds.includes(n.id)||('stationGroupId'in n&&props.selectedIds.includes(n.stationGroupId??''))).forEach(n=>{n.x+=dx;n.y+=dy;});});}
 };window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[selected,sheet,toolMode,selectTool,canEdit,readOnly,palette,inspector,catalog,props.selectedIds,props.onCopy,props.onPaste,props.canPaste]);
 const chooseFlat=(level:ProcessSheet['viewLevel'])=>{if(viewLevelOverride)return;const commit=()=>{if(!mounted.current||activeScope.current!==hierarchyScope)return;navigation.showFlat();if(sheet.viewLevel!==level)props.onLevel(level);};if(props.onHierarchyTransition)props.onHierarchyTransition(commit);else commit();};
 const fit=()=>editorArea.current?.querySelector<HTMLButtonElement>('.canvas-controls button:last-child')?.click();
 const viewCommands=<><h3>Детализация</h3><button type="button" role="menuitemradio" disabled={!sheet.hierarchy} aria-checked={!navigation.flatMode} onClick={()=>navigation.navigate({kind:'sheet'},'hierarchy')}>Иерархия листа</button>{!sheet.hierarchy&&<p className="ui-help">Процессы ещё не созданы</p>}{(['stations','steps'] as const).map((level,index)=><button key={level} type="button" role="menuitemradio" disabled={!!viewLevelOverride} aria-checked={navigation.flatMode&&displayedViewLevel===level} onClick={()=>chooseFlat(level)}>Плоская схема · {index?'Шаги':'Столы'}</button>)}{viewLevelOverride&&<p className="ui-help">Временно раскрыт шаг из 8D</p>}<label className="checkbox"><input type="checkbox" checked={grid} onChange={event=>setGrid(event.target.checked)}/>Сетка 20 px</label><button type="button" disabled={canEdit} onClick={()=>act(s=>{[...s.nodes,...s.groups,...s.stickies].forEach(object=>{object.x=Math.round(object.x/20)*20;object.y=Math.round(object.y/20)*20;});})}>Выровнять по сетке 20 px</button><button type="button" onClick={()=>props.onViewport({x:0,y:0,scale:1})}>Масштаб 100%</button><button type="button" onClick={fit}>Вписать</button></>;
 const toggleQueues=()=>{if(mobile){setPalette(false);setCatalog(false);setInspector(false);}bufferViewer.setOpen(!bufferViewer.open);};
 const inspectorVisible=selected?inspectSelection&&(!mobile||inspector):!mobile;
 const surface=mobile?(catalog?'catalog':palette?'objects':inspectorVisible?'properties':bufferViewer.open?'queues':'map'):'desktop';
 const canvasVisibility=mobile&&catalog?'hidden':'visible';
 return <section className="editor-workspace" aria-label="Редактор листа" data-editor-surface={surface} data-canvas-visibility={canvasVisibility}>
  <div className="validator-strip">
   <button type="button" aria-expanded={showDiagnostics} onClick={()=>setShowDiagnostics(!showDiagnostics)}>Ошибок: {analysis.errors.length} · Предупреждений: {analysis.warnings.length}</button>
   <span className={`status ${sheet.shiftConfig.timeUnitConfirmed?'success':'warning'}`}>{sheet.shiftConfig.timeUnitConfirmed?'Такт подтверждён':'Секунды не подтверждены'}</span><span className="status provisional">Предварительно (PROVISIONAL)</span>
   <button type="button" className="editor-queue-trigger" aria-expanded={bufferViewer.open} onClick={toggleQueues}>Очереди модели</button>
  </div>
  {(toolMode==='connect'||toolMode==='place'||toolMode==='zoom')&&<p className="editor-context-message" role="status">{toolMode==='connect'?`Связь: ${transportMethod}. Выберите исходный объект и получателя.`:toolMode==='zoom'?'Масштаб: нажмите на точку карты для увеличения.':`Размещение: ${placementKind?labels[placementKind]:'элемент'}${placementStation?` · ${sheet.groups.find(group=>group.id===placementStation)?.title??''}`:''}. Нажмите место на карте.`}<button type="button" onClick={()=>{selectTool('select');setPlacementKind(null);setPlacementStation(undefined);}}>Отменить · Esc</button></p>}
  {showDiagnostics&&<section className="diagnostics" aria-label="Диагностика"><p>{sheet.shiftConfig.timeUnitConfirmed?'Такт подтверждён':'Секунды не подтверждены'} · Предварительно (PROVISIONAL)</p>{analysis.validation.map((item,index)=><button type="button" key={index} className={item.severity==='error'?'error-text':''} onClick={()=>{if(item.entityIds[0]){onSelect(item.entityIds[0]);showInspector();}}}>{item.messageRu}</button>)}</section>}
  {error&&<p className="ui-alert ui-alert--danger" role="alert">{error}<button type="button" onClick={()=>setError('')}>Закрыть</button></p>}
  <div ref={editorArea} className={`editor-layout${palette?' has-navigator':''}${inspectorVisible?' has-inspector':''}${bufferViewer.open?' buffer-playback-expanded':''}`}>
   <nav className="editor-toolrail" aria-label="Инструменты редактора">
    <div className="toolrail-primary">
    <button type="button" aria-pressed={toolMode==='select'} onClick={()=>selectTool('select')} aria-label="Выбор" title="Выбор"><span aria-hidden="true">↖</span><small>Выбор</small></button>
    <button type="button" aria-pressed={toolMode==='pan'} onClick={()=>selectTool('pan')} aria-label="Сдвиг" title="Сдвиг"><span aria-hidden="true">✥</span><small>Сдвиг</small></button>
    <button type="button" aria-pressed={toolMode==='zoom'} onClick={()=>selectTool('zoom')} aria-label="Масштаб" title="Масштаб"><span aria-hidden="true">⌕</span><small>Масштаб</small></button>
    <button type="button" disabled={canEdit} aria-pressed={toolMode==='place'&&placementKind==='step'} onClick={()=>beginPlacement('step')} aria-label="Шаг" title={placementStation?`Шаг · ${sheet.groups.find(group=>group.id===placementStation)?.title}`:'Шаг'}><span aria-hidden="true">＋</span><small>Шаг</small></button>
    <button type="button" disabled={canEdit} aria-pressed={toolMode==='connect'} onClick={()=>selectTool(toolMode==='connect'?'select':'connect')} aria-label="Связь" title="Связь"><span aria-hidden="true">↗</span><small>Связь</small></button>
    </div>
    <button className="toolrail-more-toggle" type="button" aria-expanded={railMoreOpen} onClick={()=>setRailMoreOpen(open=>!open)} aria-label="Ещё инструменты" title="Ещё"><span aria-hidden="true">•••</span><small>Ещё</small></button>
    <div className={`toolrail-more${railMoreOpen?' is-open':''}`}>
     <button type="button" aria-expanded={catalog} onClick={()=>{setCatalog(!catalog);setPalette(false);setInspector(false);bufferViewer.setOpen(false);setRailMoreOpen(false);}} aria-label="Элементы" title="Элементы"><span aria-hidden="true">▦</span><small>Элементы</small></button>
     <button type="button" aria-expanded={palette} onClick={()=>{changeNavigator(!palette);setRailMoreOpen(false);}} aria-label="Список объектов" title="Список объектов"><span aria-hidden="true">☷</span><small>Объекты</small></button>
     <button type="button" disabled={!selected} onClick={()=>{showInspector();setRailMoreOpen(false);}} aria-label="Свойства" title="Свойства"><span aria-hidden="true">☰</span><small>Свойства</small></button>
    </div>
   </nav>
   <aside className="palette" aria-label="Каталог элементов" hidden={mobile&&!catalog}>
    {mobile&&<button type="button" onClick={()=>setCatalog(false)}>К карте</button>}
    <h2>Шаблоны</h2><label className="palette-search">Найти элемент<input type="search" value={paletteSearch} onChange={event=>setPaletteSearch(event.target.value)} placeholder="Поиск…" /></label><div className="palette-quick-tools"><button type="button" onClick={props.onUndo} disabled={canEdit}>Отменить</button><button type="button" onClick={props.onRedo} disabled={canEdit}>Повторить</button></div>
    <p className="ui-help">Shift + щелчок — несколько объектов. Выбрано: {props.selectedIds.length}</p>
    {([
      ['Начало и конец',['warehouse','output']],['Операции',['operation','workstation','machine','assembly','otk','step']],['Составные',['group','ref','sticky','text']],
    ] as const).map(([category,kinds])=>{const matches=kinds.filter(kind=>labels[kind].toLocaleLowerCase('ru').includes(paletteSearch.trim().toLocaleLowerCase('ru')));return matches.length?<section className="palette-category" key={category}><h2>{category}</h2><div className="palette-cards">{matches.map(kind=><button type="button" key={kind} disabled={canEdit} draggable={!canEdit} onDragStart={event=>event.dataTransfer.setData('text/plain',kind)} onClick={()=>beginPlacement(kind)}><span className={`palette-preview palette-preview--${kind}`} aria-hidden="true"><span/><i/><i/></span><span>{labels[kind]}</span></button>)}</div></section>:null;})}
    {![...Object.values(labels),'Вручную','Тележка','Машина','Грузовик'].some(label=>label.toLocaleLowerCase('ru').includes(paletteSearch.trim().toLocaleLowerCase('ru')))&&paletteSearch.trim()?<p role="status">Элементы не найдены.</p>:null}
    {(['Вручную','Тележка','Машина','Грузовик'] as const).some(method=>method.toLocaleLowerCase('ru').includes(paletteSearch.trim().toLocaleLowerCase('ru')))&&<section className="palette-category" aria-label="Способы переноса"><h2>Способ переноса</h2><div className="palette-cards">{(['Вручную','Тележка','Машина','Грузовик'] as const).filter(method=>method.toLocaleLowerCase('ru').includes(paletteSearch.trim().toLocaleLowerCase('ru'))).map(method=><button type="button" key={method} disabled={canEdit} aria-pressed={transportMethod===method&&toolMode==='connect'} onClick={()=>{setTransportMethod(method);setToolMode('connect');setPlacementKind(null);setPlacementStation(undefined);if(mobile){setCatalog(false);setPalette(false);setInspector(false);bufferViewer.setOpen(false);}}}><span className={`transport-preview transport-preview--${method==='Вручную'?'manual':method==='Тележка'?'cart':method==='Машина'?'vehicle':'truck'}`} aria-hidden="true"><span/><i/><i/></span><span>{method}</span></button>)}</div></section>}
    <h2>Детализация</h2><div className="segmented"><button type="button" disabled={!!viewLevelOverride} aria-pressed={navigation.flatMode&&displayedViewLevel==='stations'} onClick={()=>chooseFlat('stations')}>Столы</button><button type="button" disabled={!!viewLevelOverride} aria-pressed={navigation.flatMode&&displayedViewLevel==='steps'} onClick={()=>chooseFlat('steps')}>Шаги</button></div>
    {viewLevelOverride&&<p className="ui-help">Временно раскрыт шаг из 8D</p>}
    <WorkspaceMenu title="Вид" label="Вид редактора">{viewCommands}</WorkspaceMenu>
    <WorkspaceMenu title="Действия" label="Действия редактора"><button type="button" disabled={!selected} onClick={showInspector}>Свойства выбранного объекта</button><button type="button" disabled={!!copyReason} onClick={copy}>Копировать</button>{copyReason&&<p className="ui-help">{copyReason}</p>}<button type="button" disabled={!!pasteReason} onClick={paste}>Вставить</button>{pasteReason&&<p className="ui-help">{pasteReason}</p>}<button type="button" disabled={canEdit||!selected} onClick={remove}>Удалить выбранное</button></WorkspaceMenu>
   </aside>
   <div className="editor-canvas-column">
   <HierarchyPanel sheet={sheet} view={hierarchyView} path={navigation.path} heading={navigation.heading} selected={selected} readOnly={readOnly} onSelect={onSelect} onNavigate={navigation.navigate} onRequest={request=>{if(!readOnly){closePanels();setHierarchyRequest(request);}}} onFlow={openFlow} cache={hierarchyDrafts} announcement={navigation.announcement} navigatorOpen={palette} onNavigatorChange={changeNavigator} flatLabel={vsm?'КПСЦ · карта потока создания ценности':navigation.flatMode?`Плоская схема · ${displayedViewLevel==='stations'?'Столы':'Шаги'}`:undefined}/>

<div className="canvas-drop" onDragOver={event=>event.preventDefault()} onDrop={event=>{event.preventDefault();const kind=event.dataTransfer.getData('text/plain') as ElementKind;if(!labels[kind]||canEdit)return;const group=sheet.groups.find(item=>item.id===selected);if(kind==='step'&&!group){beginPlacement(kind);return;}const rect=event.currentTarget.getBoundingClientRect();createObject(kind,{x:(event.clientX-rect.left-props.viewport.x)/props.viewport.scale,y:(event.clientY-rect.top-props.viewport.y)/props.viewport.scale},kind==='step'?group?.id:undefined);}}><Canvas hierarchyFocus={navigation.flatMode?undefined:navigation.focus} onOpenLevel={navigation.navigate} bufferSlice={bufferViewer.open?bufferViewer.slice:null} onBufferAnnotationCount={reportBufferCount} onProblemSelect={()=>{setInspectSelection(true);setPalette(false);setCatalog(false);setInspector(true);setProblemFocus(value=>value+1);}} losses={props.losses} selectedIds={props.selectedIds} sheet={sheet} viewLevelOverride={viewLevelOverride} analysis={analysis} selected={selected} onSelect={(id,additive)=>{onSelect(id,additive);if(!mobile)setInspector(true);}} onMove={(id,x,y)=>act(s=>{const origin=s.nodes.find(n=>n.id===id)??s.groups.find(n=>n.id===id)??s.stickies.find(n=>n.id===id);if(!origin)return;const dx=x-origin.x,dy=y-origin.y,ids=props.selectedIds.includes(id)?props.selectedIds:[id];[...s.nodes,...s.groups,...s.stickies].filter(n=>ids.includes(n.id)||('stationGroupId'in n&&ids.includes(n.stationGroupId??''))).forEach(n=>{n.x+=dx;n.y+=dy;});})} onConnect={(from,to)=>{if(sheet.hierarchy?.containers.some(c=>c.id===from||c.id===to)||sheet.nodes.some(n=>n.kind==='step'&&(n.id===from||n.id===to))){setError('Соединяйте исходные производственные объекты.');return;}act(s=>connectElements(s,from,to,crypto.randomUUID(),transportMethod));selectTool('select');}} readOnly={readOnly} vsm={vsm} grid={grid} connect={toolMode==='connect'} toolMode={toolMode} onToolModeChange={selectTool} onPlace={placeAt} viewport={props.viewport} onViewport={props.onViewport}/></div>    {mobile&&bufferViewer.open&&<button type="button" onClick={()=>bufferViewer.setOpen(false)}>К карте</button>}
    <BufferPlayback viewer={bufferViewer} annotationCount={bufferCount.key===bufferViewer.slice?.key?bufferCount.count:0}/>
   </div>
   {inspectorVisible&&<div ref={inspectorPanel} className="inspector-wrap" aria-label="Панель свойств"><div className="editor-panel-header"><h2>{selectedTitle||'Свойства листа'}</h2><button type="button" onClick={closeInspector}>{mobile?'К карте':'Закрыть свойства'}</button></div>
    <NumericDraftProvider key={`${props.numericDraftScope}:${selected??'none'}`} value={{scope:`${props.numericDraftScope}:${selected??'none'}`,cache:props.numericDraftCache}}>
     {selectedContainer?<aside className="inspector" aria-label="Свойства процесса"><h3 data-inspector-heading tabIndex={-1}>Процесс · {selectedContainer.title}</h3><p>{navigation.path.map(item=>item.title).join(' / ')}</p><p>{selectedContainer.memberEntityIds.length} участников. Структурный контейнер; показатели принадлежат производственным объектам.</p><button type="button" onClick={()=>navigation.navigate({kind:'container',containerId:selectedContainer.id})}>Открыть выбранный процесс</button><button type="button" disabled={readOnly} onClick={()=>{closePanels();setHierarchyRequest({kind:'replace_membership',containerId:selectedContainer.id});}}>Состав выбранного процесса</button></aside>:<Inspector selectionCount={props.selectedIds.length} problems={collectMapProblems(props.losses??[],sheet).get(selected!)} onOpenLoss={props.onOpenLoss?id=>leaveEditor(()=>props.onOpenLoss?.(id)):undefined} onSheetChange={props.onSheetChange} onAddStep={selectedGroup&&!canEdit?()=>addStepTo(selectedGroup.id):undefined} availableSheets={props.availableSheets} key={selected!} sheet={sheet} selected={selected} readOnly={readOnly} onEdit={onEdit} onSelect={onSelect} onLoss={id=>leaveEditor(()=>props.onLoss(id))} onDraft={onDraft}/>}
    </NumericDraftProvider>
    <button className="inspector-open-actions" type="button" onClick={()=>leaveEditor(props.onMetrics)}>Предложить оптимизацию</button>
    {selectedGroup&&<button className="inspector-open-actions" type="button" onClick={()=>navigation.navigate({kind:'group',groupId:selectedGroup.id})}>Открыть действия РМ {selectedGroup.title}</button>}
    {flowReturn.current?.scope===hierarchyScope&&<button type="button" onClick={closeInspector}>Вернуться к потоку</button>}
   </div>}
  </div>
  {mobile&&selected&&surface==='map'&&<div className="editor-selection-bar"><strong>{selectedTitle}</strong>{(selectedContainer||selectedGroup)&&<button type="button" onClick={()=>navigation.navigate(selectedContainer?{kind:'container',containerId:selectedContainer.id}:{kind:'group',groupId:selectedGroup!.id})}>Открыть</button>}</div>}
  {stepTargetOpen&&<Dialog title="Куда добавить шаг?" onClose={()=>setStepTargetOpen(false)}><p>Шаг сохраняет связь с рабочим местом. Выберите место, к которому он относится.</p>{sheet.groups.length?<label className="field">Рабочее место<select value={stepTarget} onChange={event=>setStepTarget(event.target.value)}><option value="">Выберите рабочее место</option>{sheet.groups.map(group=><option key={group.id} value={group.id}>{group.code} · {group.title}</option>)}</select></label>:<div><p role="status">На листе ещё нет рабочих мест.</p><button type="button" onClick={()=>{setStepTargetOpen(false);setCatalog(true);}}>Открыть каталог и добавить рабочее место</button></div>}<div className="ui-dialog__actions"><button type="button" onClick={()=>setStepTargetOpen(false)}>Отмена</button><button className="primary" type="button" disabled={!sheet.groups.some(group=>group.id===stepTarget)} onClick={confirmStepTarget}>Добавить шаг</button></div></Dialog>}{hierarchyRequest&&<HierarchyDialog key={hierarchyScope+JSON.stringify(hierarchyRequest)} sheet={sheet} scope={props.editScope??{ownerKey:'guest',generation:0,projectId:props.projectId??'',sheetId:sheet.id,localRevision:0}} request={hierarchyRequest} cache={hierarchyDrafts} readOnly={readOnly} onApply={props.onHierarchyApply??(async()=>{throw new Error('Сохранение структуры недоступно.');})} onEdit={onEdit} onClose={()=>setHierarchyRequest(null)} onApplied={()=>{if(hierarchyRequest.kind==='physical_delete'||hierarchyRequest.kind==='dissolve')onSelect(null);}} onDraft={dirty=>props.onReloadSafety?.(`hierarchy:${hierarchyScope}`,!dirty)}/>}
 </section>;
}
/** Remount ephemeral layers on owner generation or sheet changes; caches remain owner scoped. */
export function EditorView(props:Props){return <ScopedEditorView key={JSON.stringify([props.ownerKey??null,props.editScope?.generation??0,props.projectId??'',props.sheet.id])} {...props}/>;}
