import { useId, type ReactNode } from 'react';
/** Native disclosure with one keyboard owner; commands keep their existing guards. */
export function WorkspaceMenu({title,label,children,className=''}:{title:string;label?:string;children:ReactNode;className?:string}){
 const id=useId();
 return <details className={`ui-menu ${className}`} onKeyDown={event=>{
  const menu=event.currentTarget,items=[...menu.querySelectorAll<HTMLElement>('[data-menu-action]:not(:disabled),button:not(:disabled),[role="menuitemradio"]:not(:disabled)')];
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();menu.open=false;menu.querySelector('summary')?.focus();}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key)||!items.length)return;
  event.preventDefault();event.stopPropagation();menu.open=true;
  const index=items.indexOf(document.activeElement as HTMLElement),next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowUp'?-1:1)+items.length)%items.length;
  items[next]?.focus();
 }}><summary className="ui-button ui-button--secondary" aria-label={label??title} aria-controls={id}>{title}</summary><div id={id} className="ui-menu__content" onClick={event=>{
  if((event.target as HTMLElement).closest('button:not(:disabled)')){event.currentTarget.closest('details')?.removeAttribute('open');}
 }}>{children}</div></details>;
}
