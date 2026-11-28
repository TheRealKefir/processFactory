// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NumericDraftContext, NumericField, type SharedNumericDraft } from './NumericField';
afterEach(cleanup);
describe('numeric draft fields',()=>{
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
