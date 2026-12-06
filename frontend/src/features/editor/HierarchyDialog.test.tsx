// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { beforeAll, afterEach, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HierarchyDialog } from './HierarchyDialog';
import { hierarchyFixture } from './hierarchyFixture.testUtils';
const scope = { ownerKey: 'guest' as const, generation: 1, projectId: 'project', sheetId: 'sheet', localRevision: 1 };
beforeAll(() => { HTMLDialogElement.prototype.showModal = function(){this.open=true;}; HTMLDialogElement.prototype.close=function(){this.open=false;}; });
afterEach(cleanup);
it('requires exact cascade consent and resets it when revision changes while retaining draft', async () => {
 const sheet=hierarchyFixture(), apply=vi.fn(async()=>({status:'noop' as const})), close=vi.fn();
 const props={sheet,scope,request:{kind:'replace_membership' as const,containerId:'p'},onApply:apply,onEdit:vi.fn(async()=>{}),onClose:close,onDraft:vi.fn(),cache:new Map()};
 const view=render(<HierarchyDialog {...props}/>);
 fireEvent.click(screen.getByRole('checkbox',{name:/Новый стол.*a/}));
 expect(screen.getByRole('button',{name:'Применить'})).toBeDisabled();
 fireEvent.click(screen.getByRole('checkbox',{name:/Подтверждаю расформирование/}));
 expect(screen.getByRole('button',{name:'Применить'})).toBeEnabled();
 view.rerender(<HierarchyDialog {...props} scope={{...scope,localRevision:2}}/>);
 expect(screen.getByText(/Лист изменился/)).toBeTruthy();
 expect(screen.getByRole('button',{name:'Применить'})).toBeDisabled();
 fireEvent.click(screen.getByRole('button',{name:'Обновить просмотр'}));
 expect(screen.getByRole('checkbox',{name:/Подтверждаю расформирование/})).not.toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'Отмена'}));expect(close).toHaveBeenCalled();expect(apply).not.toHaveBeenCalled();
});
it('keeps pending and failed drafts inside one modal without late closing', async()=>{
 const sheet=hierarchyFixture();let reject!:(error:Error)=>void;
 const apply=vi.fn(()=>new Promise<never>((_,r)=>{reject=r;})),close=vi.fn();
 render(<HierarchyDialog sheet={sheet} scope={scope} request={{kind:'rename',containerId:'p'}} onApply={apply} onEdit={vi.fn(async()=>{})} onClose={close} onDraft={vi.fn()} cache={new Map()}/>);
 fireEvent.change(screen.getByLabelText('Название процесса'),{target:{value:'Новое имя'}});
 fireEvent.click(screen.getByRole('button',{name:'Применить'}));
 expect(screen.getByRole('dialog')).toHaveAttribute('aria-busy','true');
 fireEvent(screen.getByRole('dialog'),new Event('cancel',{cancelable:true}));expect(close).not.toHaveBeenCalled();
 reject(new Error('Запись недоступна'));await waitFor(()=>expect(screen.getByRole('alert')).toHaveTextContent('Запись недоступна'));
 expect(screen.getByLabelText('Название процесса')).toHaveValue('Новое имя');
});
