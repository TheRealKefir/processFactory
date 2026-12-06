import { useState, type RefObject } from 'react';
import type { HierarchyFocus } from '../../hierarchy/types';
import type { ProcessSheet } from '../../types/domain';
import type { HierarchyView, HierarchyCrumb } from './hierarchyModel';
import type { HierarchyRequest, HierarchyDraftCache } from './HierarchyDialog';
import { WorkspaceMenu } from '../../app/WorkspaceMenu';
import './hierarchy.css';
interface Props { sheet:ProcessSheet;view:HierarchyView;path:HierarchyCrumb[];heading:RefObject<HTMLHeadingElement|null>;selected:string|null;readOnly:boolean;onSelect:(id:string,additive?:boolean)=>void;onNavigate:(focus:HierarchyFocus)=>void;onRequest:(request:HierarchyRequest)=>void;onFlow:(id:string,trigger:HTMLButtonElement)=>void;cache:HierarchyDraftCache;announcement:string;navigatorOpen?:boolean;onNavigatorChange?:(open:boolean)=>void;flatLabel?:string }
/** The path remains visible while objects and original flows are an optional workspace. */
export function HierarchyPanel({sheet,view,path,heading,selected,readOnly,onSelect,onNavigate,onRequest,onFlow,cache,announcement,navigatorOpen=true,onNavigatorChange,flatLabel}:Props){
 const [tab,setTab]=useState<'objects'|'flows'>('objects'),[search,setSearch]=useState('');
 const focus=view.projection.focus,current=path.at(-1)!;
 // Structure always addresses the named current level, never an unrelated selection.
 const target=focus.kind==='container'?sheet.hierarchy?.containers.find(c=>c.id===focus.containerId):undefined;
 const title=flatLabel??(focus.kind==='group'?`Действия РМ: ${current.title}`:current.title);
 const visiblePath=path.length>4?[path[0]!,...path.slice(-2)]:path;
 const objects=(flatLabel?[...sheet.groups.map(group=>({...group,kind:'group' as const})),...sheet.nodes.filter(node=>sheet.viewLevel==='steps'||node.kind!=='step')]:view.objects).filter(object=>`${object.title} ${object.id}`.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
 const physicalTitle=(id:string)=>[...sheet.groups,...sheet.nodes].find(n=>n.id===id)?.title??id;
 return <>
  <div className="hierarchy-pathbar">
   <button type="button" className="hierarchy-objects-toggle" aria-expanded={navigatorOpen} aria-controls="editor-navigator" onClick={()=>onNavigatorChange?.(!navigatorOpen)}>Объекты <span aria-hidden="true">{view.objects.length}</span></button>
   <nav aria-label="Путь процесса" className="hierarchy-path">
    {path.length>1&&<button className="hierarchy-up" type="button" aria-label="На уровень выше" onClick={()=>onNavigate(path.at(-2)!.focus)}>↑</button>}
    {!flatLabel&&visiblePath.slice(0,-1).map(p=><span className="hierarchy-crumb" key={p.id}><button type="button" onClick={()=>onNavigate(p.focus)}>{p.title}</button><span aria-hidden="true">/</span></span>)}
    <h1 ref={heading} data-workspace-heading tabIndex={-1}>{title}</h1>
   </nav>
   <WorkspaceMenu title="Путь" label={`Весь путь · ${path.length} уровней`} className="hierarchy-full-path">{path.map((p,i)=><button type="button" key={p.id} aria-current={i===path.length-1?'location':undefined} onClick={()=>onNavigate(p.focus)}>{p.title}</button>)}</WorkspaceMenu>
   <WorkspaceMenu title="Структура" label={`Структура текущего уровня: ${current.title}`}>
    <p>{current.title}</p><button type="button" disabled={readOnly} onClick={()=>onRequest({kind:'create',parentContainerId:target?.id??null})}>{target?'Создать вложенный контейнер':'Создать контейнер процесса'}</button>
    {target&&(['rename','replace_membership','reparent','dissolve'] as const).map((kind,i)=><button type="button" key={kind} disabled={readOnly} onClick={()=>onRequest({kind,containerId:target.id})}>{['Переименовать','Изменить состав','Изменить родителя','Расформировать'][i]}</button>)}
    {!!cache.size&&<button type="button" disabled={readOnly} onClick={()=>onRequest([...cache.values()][0]!.request)}>Восстановить незавершённый ввод</button>}
   </WorkspaceMenu>
  </div>
  {announcement&&<p className="editor-announcement" role="status">{announcement}</p>}
  {!view.projection.isValid&&<p className="editor-announcement ui-alert ui-alert--danger" role="alert">Некорректная иерархия. Показана плоская схема только для просмотра. Экспорт исходного документа доступен в меню проекта.</p>}
  <aside id="editor-navigator" className="hierarchy-panel" aria-label="Навигатор редактора" hidden={!navigatorOpen}>
   <div className="editor-panel-header"><h2>Объекты уровня</h2><button type="button" onClick={()=>onNavigatorChange?.(false)}>К карте</button></div>
   <div className="ui-tabs" role="tablist" aria-label="Навигатор"><button id="navigator-objects-tab" type="button" role="tab" aria-controls="navigator-objects" aria-selected={tab==='objects'} tabIndex={tab==='objects'?0:-1} onClick={()=>setTab('objects')} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();setTab('flows');document.getElementById('navigator-flows-tab')?.focus();}}}>Объекты</button><button id="navigator-flows-tab" type="button" role="tab" aria-controls="navigator-flows" aria-selected={tab==='flows'} tabIndex={tab==='flows'?0:-1} onClick={()=>setTab('flows')} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(e.key)){e.preventDefault();setTab('objects');document.getElementById('navigator-objects-tab')?.focus();}}}>Потоки</button></div>
   <section id="navigator-objects" role="tabpanel" aria-labelledby="navigator-objects-tab" hidden={tab!=='objects'}>
    <label className="field navigator-search">Поиск объектов<input type="search" value={search} onChange={event=>setSearch(event.target.value)}/></label>
    {!sheet.hierarchy&&<p className="ui-help">Процессы ещё не созданы. Контейнеры группируют объекты и не меняют расчёт.</p>}
    {!objects.length?<p>{focus.kind==='group'?'Действия РМ ещё не заданы.':'На этом уровне пока нет объектов.'}</p>:<ul className="hierarchy-object-list">{objects.map(object=><li className={`ui-list-row${selected===object.id?' is-selected':''}`} key={object.id}>
     <button type="button" aria-label={`${object.kind==='container'?'Процесс · ':object.kind==='group'?'РМ · ':''}${object.title}${object.kind==='container'||object.kind==='group'?` · ${object.id}`:''}`} aria-pressed={selected===object.id} onClick={e=>onSelect(object.id,e.shiftKey)}><strong>{object.title}</strong><small>{object.kind==='container'?'Процесс':object.kind==='group'?'РМ':'Объект'} · {object.id}{object.kind==='container'?` · ${object.memberCount} объектов`:''}</small></button>
     {(object.kind==='container'||object.kind==='group')&&<button type="button" data-hierarchy-trigger={`open:${object.id}`} aria-label={object.kind==='container'?`Открыть процесс ${object.title}`:`Открыть действия РМ ${object.title} · ${object.id}`} onClick={()=>onNavigate(object.kind==='container'?{kind:'container',containerId:object.id}:{kind:'group',groupId:object.id})}>Открыть</button>}
    </li>)}</ul>}
    {focus.kind==='group'&&<p className="ui-help">Пунктир — порядок действий. Действие-получатель/отправитель не задано для материальных потоков.</p>}
   </section>
   <section id="navigator-flows" role="tabpanel" aria-labelledby="navigator-flows-tab" hidden={tab!=='flows'}>
    <h3>Потоки уровня · {view.flows.length}</h3><p className="ui-help">Исходные переходы · {title}. Параллельные потоки показаны отдельно.</p>
    {['Вход','На уровне','Выход'].map(direction=><div key={direction}>{view.flows.filter(flow=>flow.direction===direction).map(({edge,binding,direction:label})=><div className="ui-list-row hierarchy-flow-row" key={edge.id}><strong>{physicalTitle(edge.from)} → {physicalTitle(edge.to)}</strong><span>{label} · {edge.id}</span><small>{binding}</small><button type="button" data-hierarchy-flow={edge.id} onClick={event=>onFlow(edge.id,event.currentTarget)}>Свойства потока {edge.id}</button></div>)}</div>)}
    {!view.flows.length&&<p>На этом уровне нет видимых потоков.</p>}
   </section>
  </aside>
 </>;
}
