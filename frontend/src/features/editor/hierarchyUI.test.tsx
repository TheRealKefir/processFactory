// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { beforeAll, afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { EditorView } from './EditorView';
import { hierarchyFixture } from './hierarchyFixture.testUtils';
import { analyzeSheet } from '../../engine';
beforeAll(()=>{ HTMLDialogElement.prototype.showModal=function(){this.open=true;};HTMLDialogElement.prototype.close=function(){this.open=false;}; });afterEach(cleanup);
function setup(){const sheet=hierarchyFixture();const props={ownerKey:'guest',projectId:'project',sheet,availableSheets:[sheet],numericDraftCache:new Map(),numericDraftScope:'test',onLevel:vi.fn(),analysis:analyzeSheet(sheet),readOnly:false,vsm:false,selected:null as string|null,selectedIds:[] as string[],onSelect:vi.fn(),onCopy:vi.fn(),onPaste:vi.fn(),canPaste:true,onSheetChange:vi.fn(),onEdit:vi.fn(async()=>{}),onUndo:vi.fn(),onRedo:vi.fn(),onLoss:vi.fn(),onMetrics:vi.fn(),onDraft:vi.fn(),viewport:{x:0,y:0,scale:1},onViewport:vi.fn()};const result=render(<EditorView {...props}/>);fireEvent.click(screen.getByRole('button',{name:/^Объекты/}));return {...result,props};}
it('opens container then own group actions, reads original flow and returns without document writes',async()=>{
 const view=setup();fireEvent.click(screen.getByRole('button',{name:'Открыть процесс Процесс'}));
 fireEvent.click(view.container.querySelector<HTMLButtonElement>('[data-hierarchy-trigger="open:a"]')!);
 expect(view.container.querySelector('[data-entity-id="a1"]')).toBeTruthy();expect(view.container.querySelector('[data-entity-id="b1"]')).toBeNull();
 expect(screen.getAllByText('Действие-получатель/отправитель не задано').length).toBeGreaterThan(0);
 fireEvent.click(screen.getByRole('tab',{name:'Потоки'}));const trigger=view.container.querySelector<HTMLButtonElement>('button[data-hierarchy-flow="e2"]')!;fireEvent.click(trigger);
 expect(view.props.onSelect).toHaveBeenLastCalledWith('e2');view.rerender(<EditorView {...view.props} selected="e2" selectedIds={['e2']}/>);
 fireEvent.click(screen.getByRole('button',{name:'Вернуться к потоку'}));await waitFor(()=>expect(document.activeElement).toBe(trigger));expect(trigger.closest('[hidden]')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'На уровень выше'}));expect(view.container.querySelector('[data-entity-id="a"]')).toBeTruthy();
 expect(view.props.onEdit).not.toHaveBeenCalled();expect(view.props.onUndo).not.toHaveBeenCalled();
});
it('routes wrapper shortcuts to structural dissolve without physical writes or copy',()=>{
 const view=setup();view.rerender(<EditorView {...view.props} selected="p" selectedIds={['p']}/>);
 fireEvent.keyDown(window,{key:'c',ctrlKey:true});expect(view.props.onCopy).not.toHaveBeenCalled();
 fireEvent.keyDown(window,{key:'ArrowRight'});expect(view.props.onEdit).not.toHaveBeenCalled();
 fireEvent.keyDown(window,{key:'Delete'});expect(screen.getByRole('dialog',{name:'Расформировать процесс'})).toBeTruthy();expect(view.props.onEdit).not.toHaveBeenCalled();
});
it('resets owner-scoped navigation and closed forms before reusing identical IDs',()=>{
 const view=setup();fireEvent.click(screen.getByRole('button',{name:'Открыть процесс Процесс'}));
 view.rerender(<EditorView {...view.props} ownerKey="user:other:checker"/>);fireEvent.click(screen.getByRole('button',{name:/^Объекты/}));
 expect(screen.getByRole('button',{name:'Открыть процесс Процесс'})).toBeTruthy();
 expect(view.container.querySelector('[data-entity-id="p"]')).toBeTruthy();
});
it('shows valid unknown-focus root as editable while invalid H is flat read-only',()=>{
 const view=setup();const changed=structuredClone(view.props.sheet);changed.hierarchy={containers:[]};
 view.rerender(<EditorView {...view.props} sheet={changed}/>);
 fireEvent.click(screen.getByLabelText(/Структура текущего уровня/));expect(screen.getByRole('button',{name:'Создать контейнер процесса'})).toBeDisabled();
 fireEvent.keyDown(window,{key:'z',ctrlKey:true});expect(view.props.onUndo).not.toHaveBeenCalled();
});
it.each([false,true])('preserves legacy no-H step detail through group open and Up, VSM=%s',vsm=>{
 const view=setup(),sheet=structuredClone(view.props.sheet);delete sheet.hierarchy;sheet.viewLevel='steps';
 view.rerender(<EditorView {...view.props} sheet={sheet} vsm={vsm}/>);
 expect(view.container.querySelector('[data-entity-id="a1"]')).toBeTruthy();expect(view.container.querySelector('[data-entity-id="b1"]')).toBeTruthy();
 fireEvent.click(view.container.querySelector<HTMLButtonElement>('[data-hierarchy-trigger="open:a"]')!);
 expect(view.container.querySelector('[data-entity-id="a1"]')).toBeTruthy();expect(view.container.querySelector('[data-entity-id="b1"]')).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'На уровень выше'}));
 expect(view.container.querySelector('[data-entity-id="b1"]')).toBeTruthy();expect(sheet.viewLevel).toBe('steps');
 expect(view.props.onLevel).not.toHaveBeenCalled();expect(view.props.onEdit).not.toHaveBeenCalled();
});
