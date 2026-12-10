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
it('keeps the palette focused on elements without duplicate detail/view/actions menus',()=>{
 const view=setup('p');
 expect(screen.queryByLabelText('Действия редактора')).toBeNull();
 expect(screen.queryByLabelText('Вид редактора')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'✕ Удалить'}));
 expect(screen.getByRole('dialog',{name:'Расформировать процесс'})).toBeTruthy();expect(view.props.onEdit).not.toHaveBeenCalled();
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
