import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog';
import { prepareHierarchyCommand } from '../../hierarchy/commands';
import type { HierarchyCommandResult, HierarchyIntent } from '../../hierarchy/types';
import type { SheetEditScope } from '../../store/hierarchyEditing';
import type { ProcessSheet } from '../../types/domain';
import { applyPhysicalDelete, preparePhysicalDelete } from './model';
import { hierarchyPath } from './hierarchyModel';

export type HierarchyRequest = { kind: 'create'; parentContainerId: string | null } | { [K in 'rename' | 'replace_membership' | 'reparent' | 'dissolve']: { kind: K; containerId: string } }['rename' | 'replace_membership' | 'reparent' | 'dissolve'] | { kind: 'physical_delete'; ids: string[] };
export interface HierarchyDraft { request: HierarchyRequest; title: string; parent: string; members: string[]; id: string; revision: number }
export type HierarchyDraftCache = Map<string, HierarchyDraft>;
export const hierarchyRequestKey = (request: HierarchyRequest) => JSON.stringify(request);
const titles = { create: 'Создать контейнер процесса', rename: 'Переименовать процесс', replace_membership: 'Изменить состав процесса', reparent: 'Изменить родителя процесса', dissolve: 'Расформировать процесс', physical_delete: 'Удалить производственные объекты' };
interface Props {
 sheet: ProcessSheet; scope: SheetEditScope; request: HierarchyRequest; cache: HierarchyDraftCache;
 onApply: (scope: SheetEditScope, intent: HierarchyIntent, confirmed?: readonly string[]) => Promise<HierarchyCommandResult>;
 onEdit: (update: (sheet: ProcessSheet) => void, scope?: SheetEditScope) => Promise<void>;
 onClose: () => void; onApplied?:()=>void; onDraft: (dirty: boolean) => void; readOnly?: boolean;
}
/** One bounded modal owns preview, exact cascade consent and a revision-bound durable intent. */
export function HierarchyDialog({ sheet, scope, request, cache, onApply, onEdit, onClose, onApplied, onDraft, readOnly = false }: Props) {
 const key = hierarchyRequestKey(request), container = 'containerId' in request ? sheet.hierarchy?.containers.find(c => c.id === request.containerId) : undefined;
 const [draft, setDraft] = useState<HierarchyDraft>(() => cache.get(key) ?? { request, title: container?.title ?? '', parent: request.kind === 'create' ? request.parentContainerId ?? '' : container?.parentContainerId ?? '', members: container?.memberEntityIds ?? [], id: crypto.randomUUID(), revision: scope.localRevision });
 const [base, setBase] = useState(() => ({ sheet: structuredClone(sheet), scope: { ...scope, localRevision: draft.revision } }));
 const [consent, setConsent] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState(''), [search, setSearch] = useState('');
 const alive = useRef(true), busy = useRef(false), form = useRef<HTMLFormElement>(null), latest = useRef(scope); latest.current = scope;
 useEffect(() => () => { alive.current = false; }, []);
 const stale = scope.localRevision !== base.scope.localRevision;
 useEffect(() => { setConsent(false); }, [scope.localRevision]);
 const change = (patch: Partial<HierarchyDraft>) => { const next = { ...draft, ...patch }; setDraft(next); cache.set(key, next); onDraft(true); setConsent(false); setError(''); };
 const intent = useMemo<HierarchyIntent | null>(() => {
  if (request.kind === 'physical_delete') return null;
  if (request.kind === 'create') return { kind: 'create', id: draft.id, title: draft.title, parentContainerId: draft.parent || null, memberEntityIds: draft.members };
  if (request.kind === 'rename') return { ...request, title: draft.title };
  if (request.kind === 'replace_membership') return { ...request, memberEntityIds: draft.members };
  if (request.kind === 'reparent') return { ...request, parentContainerId: draft.parent || null };
  return {kind: 'dissolve',containerId:request.containerId};
 }, [request, draft]);
 const preview = useMemo(() => {
  if (request.kind === 'physical_delete') {
   try { return { physical: preparePhysicalDelete(base.sheet, request.ids) }; } catch (e) { return { message: e instanceof Error ? e.message : 'Удаление недоступно.' }; }
  }
  return { command: prepareHierarchyCommand(base.sheet, intent!) };
 }, [base, request, intent]);
 const command = preview.command;
 const plan = command && (command.status === 'ready' || command.status === 'confirmation_required') ? command.plan : undefined;
 const dissolveIds = preview.physical?.dissolveIds ?? plan?.dissolveIds ?? [];
 const rejected = command?.status === 'rejected' ? command.diagnostics.map(d => d.messageRu) : preview.message ? [preview.message] : [];
 const path = (id: string | null, source = base.sheet) => id ? hierarchyPath(source, { kind: 'container', containerId: id }).map(p => p.title).join(' / ') : `${source.name} / Вне контейнеров`;
 const entities = [...base.sheet.groups, ...base.sheet.nodes.filter(n => !['step', 'ref', 'warehouse', 'output'].includes(n.kind))];
 const eligible = entities.filter(n => `${n.title} ${n.id}`.toLowerCase().includes(search.toLowerCase()));
 const candidate = plan?.patch.kind === 'set' ? { ...base.sheet, hierarchy: plan.patch.hierarchy } : { ...base.sheet, hierarchy: undefined };
 const clear = () => { cache.delete(key); onDraft(cache.size > 0); };
 const submit = async () => {
  if (busy.current || stale || readOnly || rejected.length || dissolveIds.length && !consent) return;
  if (command?.status === 'noop') { clear(); onClose(); return; }
  if (!preview.physical && !plan) return;
  busy.current = true; setPending(true); setError('');
  try {
   if (request.kind === 'physical_delete') await onEdit(s => applyPhysicalDelete(s, request.ids, dissolveIds), base.scope);
   else { const result = await onApply(base.scope, intent!, dissolveIds); if (result.status !== 'ready' && result.status !== 'noop') throw new Error(result.status === 'rejected' ? result.diagnostics.map(d => d.messageRu).join(' ') : 'Обновите просмотр и подтвердите расформирование.'); }
   if (!alive.current || latest.current.generation !== base.scope.generation || latest.current.ownerKey !== base.scope.ownerKey || latest.current.projectId !== base.scope.projectId || latest.current.sheetId !== base.scope.sheetId) return;
   clear(); onApplied?.(); onClose();
  } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : 'Не удалось сохранить. Повторите действие.'); }
  finally { busy.current = false; if (alive.current) setPending(false); }
 };
 const close = () => { if (!busy.current) onClose(); };
 return <Dialog title={titles[request.kind]} onClose={close} busy={pending}><form ref={form} className="hierarchy-form" onSubmit={e => { e.preventDefault(); if (rejected.length) form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus(); void submit(); }}>
  {readOnly && <p>Режим просмотра</p>}
  {stale && <div role="status" className="notice warning"><p>Лист изменился. Проверьте обновлённый состав. Ввод сохранён.</p><button type="button" disabled={pending} onClick={() => { setBase({ sheet: structuredClone(sheet), scope: { ...scope } }); const next = { ...draft, revision: scope.localRevision }; setDraft(next); if(cache.has(key))cache.set(key,next); setConsent(false); setError(''); }}>Обновить просмотр</button></div>}
  {error && <p role="alert" className="notice danger">{error}</p>}
  {!!rejected.length && <div role="alert" id="hierarchy-errors">{rejected.map((message, i) => <p key={i}>{message}</p>)}</div>}
  <fieldset disabled={pending || readOnly}>
   {(request.kind === 'create' || request.kind === 'rename') && <label className="field">Название процесса<input value={draft.title} maxLength={200} aria-invalid={rejected.length > 0} aria-describedby={rejected.length ? 'hierarchy-errors' : undefined} onChange={e => change({ title: e.target.value })} /></label>}
   {(request.kind === 'create' || request.kind === 'reparent') && <label className="field">Родительский контейнер<select value={draft.parent} onChange={e => change({ parent: e.target.value })}><option value="">{base.sheet.name} / Вне контейнеров</option>{base.sheet.hierarchy?.containers.map(c => {
    let current: string | null = c.id; const visited = new Set<string>();
    while(current && !visited.has(current)){visited.add(current);current=base.sheet.hierarchy!.containers.find(item=>item.id===current)?.parentContainerId??null;}
    const invalid = request.kind === 'reparent' && visited.has(request.containerId);
    return <option key={c.id} value={c.id} disabled={invalid}>{path(c.id)}{invalid ? ' — собственный потомок недоступен' : ''}</option>;
   })}</select></label>}
   {(request.kind === 'create' || request.kind === 'replace_membership') && <><p>Состав процесса. Исключённые участники перейдут на корень листа, вне контейнеров. Назначение действий РМ сохраняется.</p><label className="field">Поиск участников<input value={search} onChange={e=>setSearch(e.target.value)} /></label><div className="hierarchy-member-list">{eligible.map(n => {
    const owner = base.sheet.hierarchy?.containers.find(c => c.memberEntityIds.includes(n.id));
    const moving = owner && (request.kind === 'create' || owner.id !== request.containerId);
    return <label className="checkbox" key={n.id}><input type="checkbox" checked={draft.members.includes(n.id)} onChange={e => change({ members: e.target.checked ? [...draft.members, n.id] : draft.members.filter(id => id !== n.id) })} /><span>{n.title} · {n.id}<small>{moving ? `Перенести из ${path(owner.id)}` : `Текущий состав: ${path(owner?.id ?? null)}`}</small></span></label>;
   })}</div>{request.kind === 'replace_membership' && <details><summary>Вложенные контейнеры: состав только для просмотра</summary>{base.sheet.hierarchy?.containers.filter(c=>c.id!==request.containerId&&hierarchyPath(base.sheet,{kind:'container',containerId:c.id}).some(p=>p.id===request.containerId)).map(c=><p key={c.id}>{path(c.id)}: {c.memberEntityIds.join(', ')}</p>)}</details>}</>}
   <section aria-label="Предварительный просмотр"><h3>Предварительный просмотр</h3>
    {request.kind === 'rename' && <p>{container?.title} → {draft.title}</p>}
    {(request.kind === 'create' || request.kind === 'reparent') && <p>Итоговый путь: {path(draft.parent || null)} / {request.kind === 'create' ? draft.title : container?.title}</p>}
    {plan?.membershipDelta.map(delta=><p key={delta.entityId}>{entities.find(n=>n.id===delta.entityId)?.title ?? delta.entityId} · {delta.entityId}: {path(delta.fromContainerId)} → {path(delta.toContainerId,candidate)}</p>)}
    {request.kind === 'dissolve' && <><p>РМ, действия и производственные связи сохранятся.</p><p>{path(request.containerId)} → {path(container?.parentContainerId ?? null)}</p>{container?.memberEntityIds.map(id=><p key={id}>Участник {id} → {path(container.parentContainerId)}</p>)}{base.sheet.hierarchy?.containers.filter(c=>c.parentContainerId===request.containerId).map(c=><p key={c.id}>{path(c.id)} → {path(container?.parentContainerId??null)} / {c.title}</p>)}</>}
    {preview.physical && <><p>Будут удалены объекты, их действия и связанные переходы:</p><ul>{preview.physical.deletedIds.map(id=><li key={id}>{id}</li>)}</ul></>}
    {!!dissolveIds.length && <><p>Расформирование, от самого глубокого уровня:</p><ol>{dissolveIds.map(id=><li key={id}>{path(id)} · {id}</li>)}</ol><label className="checkbox"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)} />Подтверждаю расформирование всех перечисленных контейнеров</label></>}
    {(plan?.patch.kind === 'remove' || preview.physical && !preview.physical.candidate.hierarchy && base.sheet.hierarchy) && <p>Контейнеров не останется; лист сохранит плоскую структуру.</p>}
   </section>
  </fieldset><footer><button type="button" disabled={pending} onClick={close}>Отмена</button><button type="button" disabled={pending} onClick={()=>{clear();onClose();}}>Сбросить ввод</button><button type="submit" disabled={pending || readOnly || stale || !!rejected.length || !!dissolveIds.length && !consent}>{pending ? 'Сохраняется…' : 'Применить'}</button></footer>
 </form></Dialog>;
}
