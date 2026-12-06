// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EditorView } from './EditorView';
import { hierarchyFixture } from './hierarchyFixture.testUtils';
import { analyzeSheet } from '../../engine';
beforeAll(()=>{HTMLDialogElement.prototype.showModal=function(){this.open=true;};HTMLDialogElement.prototype.close=function(){this.open=false;};});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function setup(selected:string|null=null,mobile=false){
 vi.stubGlobal('matchMedia',()=>({matches:mobile,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
 const sheet=hierarchyFixture(),props={sheet,analysis:analyzeSheet(sheet),availableSheets:[sheet],numericDraftCache:new Map(),numericDraftScope:'scope',onLevel:vi.fn(),readOnly:false,vsm:false,selected,selectedIds:selected?[selected]:[],onSelect:vi.fn(),onCopy:vi.fn(),onPaste:vi.fn(),canPaste:false,onSheetChange:vi.fn(),onEdit:vi.fn(async()=>{}),onUndo:vi.fn(),onRedo:vi.fn(),onLoss:vi.fn(),onMetrics:vi.fn(),onDraft:vi.fn(),viewport:{x:0,y:0,scale:1},onViewport:vi.fn(),onViewChange:vi.fn()};
 return {...render(<EditorView {...props}/>),props};
}
it('keeps the original tools palette and a compact sheet summary before selecting an object',()=>{
 const view=setup();expect(screen.getByRole('complementary',{name:'Каталог элементов'})).toBeTruthy();expect(screen.getByText('Свойства листа')).toBeTruthy();
 expect(screen.getByRole('button',{name:/Объекты/}).getAttribute('aria-expanded')).toBe('false');
 expect(view.container.querySelector('[data-workspace-heading]')).toBeTruthy();
});
it('keeps selected-object commands under an unambiguous actions menu',()=>{
 const view=setup('p');const trigger=screen.getByLabelText('Действия редактора');fireEvent.click(trigger);
 const menu=trigger.parentElement!;expect(within(menu).getByRole('button',{name:'Копировать',hidden:true})).toBeDisabled();
 fireEvent.click(within(menu).getByRole('button',{name:'Удалить выбранное',hidden:true}));
 expect(screen.getByRole('dialog',{name:'Расформировать процесс'})).toBeTruthy();expect(view.props.onEdit).not.toHaveBeenCalled();
});
it('exposes flat view choices separately from editor/vsm without editing on hierarchy navigation',()=>{
 const view=setup();const menu=screen.getByLabelText('Вид редактора').closest('details')!;fireEvent.click(menu.querySelector('summary')!);
 fireEvent.click(within(menu).getByRole('menuitemradio',{name:'Плоская схема · Шаги',hidden:true}));
 expect(view.props.onLevel).toHaveBeenCalledWith('steps');expect(view.props.onEdit).not.toHaveBeenCalled();
});
it('keeps a mobile tap on the map and opens properties only on request',()=>{
 const view=setup('a',true);expect(screen.queryByLabelText('Свойства элемента')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Свойства'}));expect(screen.getByLabelText('Свойства элемента')).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'К карте'}));expect(screen.queryByLabelText('Свойства элемента')).toBeNull();expect(view.props.onViewport).not.toHaveBeenCalled();
});

it('labels the value-stream workspace as KPСЦ instead of a flat schema',()=>{
 const view=setup();view.rerender(<EditorView {...view.props} vsm />);
 expect(screen.getByRole('heading',{name:/КПСЦ · карта потока создания ценности/})).toBeTruthy();
 expect(screen.queryByRole('heading',{name:/Плоская схема/})).toBeNull();
});
