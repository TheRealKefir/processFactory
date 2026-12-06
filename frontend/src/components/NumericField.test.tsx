// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NumericDraftContext, NumericField, type SharedNumericDraft } from './NumericField';
afterEach(cleanup);
describe('numeric draft fields',()=>{
 it.each(['Escape','same-value commit'])('clears the scoped cache before publishing validity after %s',mode=>{
  const cache=new Map<string,SharedNumericDraft>();
  const seenDirty:boolean[]=[];
  render(<NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" value={3} onCommit={vi.fn()}
   onValidity={valid=>{if(valid)seenDirty.push(cache.has('sheet:node:Время'));}}/></NumericDraftContext.Provider>);
  const field=screen.getByLabelText('Время');
  fireEvent.change(field,{target:{value:'-'}});
  if(mode==='same-value commit')fireEvent.change(field,{target:{value:'3'}});
  expect(cache.size).toBe(1);
  if(mode==='Escape')fireEvent.keyDown(field,{key:'Escape'});else fireEvent.blur(field);
  expect(seenDirty).toEqual([false]);
 });
 it('acknowledges a successful scoped save after unmount and restores the saved value cleanly',async()=>{
  let finish!:()=>void;const pending=new Promise<void>(resolve=>{finish=resolve;});
  const cache=new Map<string,SharedNumericDraft>(), validity=vi.fn();
  const component=(value:number)=> <NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" fieldKey="duration" value={value} onCommit={()=>pending} onValidity={validity}/></NumericDraftContext.Provider>;
  const view=render(component(3));
  fireEvent.change(screen.getByLabelText('Время'),{target:{value:'7'}});fireEvent.blur(screen.getByLabelText('Время'));view.unmount();
  await act(async()=>{finish();await pending;});
  expect(cache.has('sheet:node:duration')).toBe(false);
  expect(validity).toHaveBeenLastCalledWith(true,'sheet:node:duration');
  render(component(7));expect((screen.getByLabelText('Время') as HTMLInputElement).value).toBe('7');
  expect(cache.size).toBe(0);
 });
 it('cleans the restored instance when its submitted revision finishes after remount',async()=>{
  let finish!:()=>void;const pending=new Promise<void>(resolve=>{finish=resolve;});
  const cache=new Map<string,SharedNumericDraft>();
  const component=(value:number)=> <NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" value={value} onCommit={()=>pending}/></NumericDraftContext.Provider>;
  const view=render(component(3));fireEvent.change(screen.getByLabelText('Время'),{target:{value:'7'}});fireEvent.blur(screen.getByLabelText('Время'));view.unmount();
  const second=render(component(7));await act(async()=>{finish();await pending;});
  second.rerender(component(9));
  expect((screen.getByLabelText('Время') as HTMLInputElement).value).toBe('9');expect(cache.size).toBe(0);
 });
 it.each(['9','7'])('preserves a newer remounted draft (%s) when an old save succeeds',async newer=>{
  let finish!:()=>void;const pending=new Promise<void>(resolve=>{finish=resolve;});
  const cache=new Map<string,SharedNumericDraft>(), validity=vi.fn();
  const component=()=> <NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" value={3} onCommit={()=>pending} onValidity={validity}/></NumericDraftContext.Provider>;
  const view=render(component());fireEvent.change(screen.getByLabelText('Время'),{target:{value:'7'}});fireEvent.blur(screen.getByLabelText('Время'));view.unmount();
  const second=render(component());fireEvent.change(screen.getByLabelText('Время'),{target:{value:'8'}});fireEvent.change(screen.getByLabelText('Время'),{target:{value:newer}});
  await act(async()=>{finish();await pending;});
  expect(cache.get('sheet:node:Время')).toMatchObject({text:newer,dirty:true});
  expect(validity).toHaveBeenLastCalledWith(false,'sheet:node:Время');
  second.unmount();render(component());expect((screen.getByLabelText('Время') as HTMLInputElement).value).toBe(newer);
 });
 it('retains a failed scoped save after unmount for a later retry',async()=>{
  let fail!:(error:Error)=>void;const pending=new Promise<void>((_resolve,reject)=>{fail=reject;});
  const cache=new Map<string,SharedNumericDraft>(), validity=vi.fn();
  const component=()=> <NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" value={3} onCommit={()=>pending} onValidity={validity}/></NumericDraftContext.Provider>;
  const view=render(component());fireEvent.change(screen.getByLabelText('Время'),{target:{value:'7'}});fireEvent.blur(screen.getByLabelText('Время'));view.unmount();
  await act(async()=>{fail(new Error('Storage unavailable'));});
  expect(cache.get('sheet:node:Время')).toMatchObject({text:'7',dirty:true});
  render(component());expect((screen.getByLabelText('Время') as HTMLInputElement).value).toBe('7');
  expect(validity).toHaveBeenLastCalledWith(false,'sheet:node:Время');
 });
 it('discards invalid scoped input with Escape and restores the saved number',()=>{
  const cache=new Map<string,SharedNumericDraft>(), validity=vi.fn(), commit=vi.fn();
  render(<NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" value={3} min={0} onCommit={commit} onValidity={validity}/></NumericDraftContext.Provider>);
  const field=screen.getByLabelText('Время') as HTMLInputElement;
  fireEvent.change(field,{target:{value:'-1'}});fireEvent.keyDown(field,{key:'Escape'});
  expect(field.value).toBe('3');expect(field.getAttribute('aria-invalid')).toBe('false');
  expect(cache.size).toBe(0);expect(validity).toHaveBeenLastCalledWith(true,'sheet:node:Время');expect(commit).not.toHaveBeenCalled();
 });
 it('keeps newer input dirty when a pending save finishes after Escape',async()=>{
  let finish!:()=>void;const pending=new Promise<void>(resolve=>{finish=resolve;});
  const cache=new Map<string,SharedNumericDraft>(), validity=vi.fn();
  render(<NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" value={3} onCommit={()=>pending} onValidity={validity}/></NumericDraftContext.Provider>);
  const field=screen.getByLabelText('Время') as HTMLInputElement;
  fireEvent.change(field,{target:{value:'7'}});fireEvent.blur(field);fireEvent.keyDown(field,{key:'Escape'});
  expect(field.value).toBe('3');expect(cache.size).toBe(0);
  fireEvent.change(field,{target:{value:'7'}});await act(async()=>{finish();await pending;});
  expect(cache.get('sheet:node:Время')).toMatchObject({text:'7',dirty:true});
  expect(validity).toHaveBeenLastCalledWith(false,'sheet:node:Время');
 });
 it('restores a scoped draft after remount and keeps its stable gate invalid',()=>{
  const cache=new Map<string,SharedNumericDraft>(), validity=vi.fn();
  const component=()=> <NumericDraftContext.Provider value={{scope:'sheet:node',cache}}><NumericField label="Время" value={3} onCommit={vi.fn()} onValidity={validity}/></NumericDraftContext.Provider>;
  const view=render(component());fireEvent.change(screen.getByLabelText('Время'),{target:{value:'-'}});
  expect(validity).toHaveBeenLastCalledWith(false,'sheet:node:Время');view.unmount();
  expect(validity).toHaveBeenLastCalledWith(false,'sheet:node:Время');render(component());
  expect((screen.getByLabelText('Время') as HTMLInputElement).value).toBe('-');
 });
 it('keeps another invalid field gated after a valid field commits',async()=>{
  const invalid = new Set<string|undefined>();
  const validity=(valid:boolean,id?:string)=>{if(valid)invalid.delete(id);else invalid.add(id);};
  const view=render(<><NumericField label="Поле A" value={3} min={0} onCommit={vi.fn()} onValidity={validity}/><NumericField label="Поле B" value={4} min={0} onCommit={vi.fn()} onValidity={validity}/></>);
  const first=screen.getByLabelText('Поле A'),second=screen.getByLabelText('Поле B');
  fireEvent.change(first,{target:{value:'-'}});fireEvent.blur(first);
  fireEvent.change(second,{target:{value:'8'}});fireEvent.blur(second);
  await act(async()=>{});
  expect(invalid.size).toBe(1);expect(invalid.has(undefined)).toBe(false);
  view.unmount();expect(invalid.size).toBe(0);
 });
 it('keeps a pending save invalid and retains the value and accessible label on failure',async()=>{
  let reject!:(error:Error)=>void;
  const pending=new Promise<void>((_resolve,fail)=>{reject=fail;});const validity=vi.fn();
  render(<NumericField label="Количество" value={3} min={0} onCommit={()=>pending} onValidity={validity}/>);
  const input=screen.getByLabelText('Количество');fireEvent.focus(input);fireEvent.change(input,{target:{value:'7'}});fireEvent.blur(input);
  expect(validity).toHaveBeenLastCalledWith(false,expect.any(String));
  await act(async()=>{reject(new Error('Хранилище недоступно'));});
  expect((input as HTMLInputElement).value).toBe('7');expect(input.getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByRole('textbox',{name:'Количество'})).toBe(input);
  expect(screen.getByText('Хранилище недоступно')).toBeTruthy();expect(validity).toHaveBeenLastCalledWith(false,expect.any(String));
 });
 it('keeps the field label unchanged after an invalid numeric draft',()=>{
  render(<NumericField label="Количество" value={3} min={0} onCommit={vi.fn()}/>);
  const input=screen.getByLabelText('Количество');fireEvent.change(input,{target:{value:'-1'}});
  expect(screen.getByRole('textbox',{name:'Количество'})).toBe(input);
  expect(screen.getByLabelText('Количество',{exact:true})).toBe(input);
 });
 it('retains empty invalid input after blur and never commits zero',()=>{const commit=vi.fn();render(<NumericField label="Количество" value={5} min={0} integer onCommit={commit}/>);const input=screen.getByLabelText('Количество');fireEvent.focus(input);fireEvent.change(input,{target:{value:''}});fireEvent.blur(input);expect((input as HTMLInputElement).value).toBe('');expect(commit).not.toHaveBeenCalled();expect(input.getAttribute('aria-invalid')).toBe('true');});
 it('commits an explicit zero and a decimal comma only on commit',()=>{const commit=vi.fn();render(<NumericField label="Количество" value={5} min={0} onCommit={commit}/>);const input=screen.getByLabelText('Количество');fireEvent.focus(input);fireEvent.change(input,{target:{value:'0'}});expect(commit).not.toHaveBeenCalled();fireEvent.blur(input);expect(commit).toHaveBeenCalledWith(0);fireEvent.focus(input);fireEvent.change(input,{target:{value:'1,5'}});fireEvent.keyDown(input,{key:'Enter'});expect(commit).toHaveBeenLastCalledWith(1.5);});
 it('keeps missing optional stock distinct from zero',()=>{const commit=vi.fn();render(<NumericField label="Запас" value={10} min={0} integer optional onCommit={commit}/>);const input=screen.getByLabelText('Запас');fireEvent.focus(input);fireEvent.change(input,{target:{value:''}});fireEvent.blur(input);expect(commit).toHaveBeenCalledWith(null);});
});
it('marks intermediate input stale immediately but announces validation only after commit',()=>{
 const validity=vi.fn(),commit=vi.fn();render(<NumericField label="Время" value={3} min={0} onCommit={commit} onValidity={validity}/>);
 const field=screen.getByLabelText('Время');fireEvent.change(field,{target:{value:'-'}});
 expect(validity).toHaveBeenLastCalledWith(false,expect.any(String));expect(field.getAttribute('aria-invalid')).toBe('false');
 fireEvent.blur(field);expect(field.getAttribute('aria-invalid')).toBe('true');expect(commit).not.toHaveBeenCalled();
});
