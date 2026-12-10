import { useEffect, useRef, useState } from 'react';
import type { MetricsViewProps } from './types';
import { financialAvailable, num, rub } from './model';
import { ErrorMessage, NumberField, TableRegion } from './primitives';

export function InventoryPanel(props: MetricsViewProps & { stale: boolean }) {
  const { sheet, analysis, readOnly, onEdit, stale } = props;
  const [showFasteners, setShowFasteners] = useState(true);
  const [newName, setNewName] = useState('');
  const [newFastener, setNewFastener] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(Symbol());
  const pending = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const available = !stale && financialAvailable(analysis);
  const edit = (update: Parameters<MetricsViewProps['onEdit']>[0]) => {
    void onEdit(update).catch(caught => { if (mounted.current) setError(caught instanceof Error ? caught.message : 'Не удалось записать НЗП.'); });
  };
  const add = async () => {
    const name = newName.trim(), isFastener = newFastener, submittedRevision = revision.current;
    if (!name || readOnly || pending.current) return;
    pending.current = true; setBusy(true); setError('');
    try {
      await onEdit(next => { next.nzpItems.push({ id: crypto.randomUUID(), name, priceRub: 0, qtyStart: 0, qtyEnd: 0, isFastener }); });
      // A successful older request acknowledges only its own input, including ABA.
      if (mounted.current && revision.current === submittedRevision) { setNewName(''); setNewFastener(false); }
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : `Не удалось добавить позицию «${name}». Ввод сохранён.`);
    } finally { pending.current = false; if (mounted.current) setBusy(false); }
  };
  return <section className="mx-inventory"><div className="mx-section-heading"><h2>Незавершённое производство</h2><strong className="ui-number">Итого: {num(available ? analysis.nzp.totalQtyWithoutFasteners : null)} шт · {rub(available ? analysis.nzp.totalRubWithoutFasteners : null)}</strong></div>
    <p className="ui-help">Без метизов. Фильтр меняет только список, а не итог и сохранённые позиции.</p>
    <label className="checkbox"><input type="checkbox" checked={showFasteners} onChange={event => setShowFasteners(event.target.checked)} /> Показывать метизы</label>
    {!available && <p className="ui-alert ui-alert--warning">{stale ? 'Неактуально: завершите числовой ввод.' : 'Итог НЗП недоступен: исправьте данные позиций.'}</p>}
    <ErrorMessage error={error} />
    <TableRegion label="Бланк НЗП"><table className="mx-inventory-table"><caption className="mx-visually-hidden">Позиции НЗП, цены, количество и включение в итог</caption><thead><tr><th scope="col">Позиция</th><th scope="col">Цена, ₽/шт</th><th scope="col">Начало, шт</th><th scope="col">Конец, шт</th><th scope="col">Сумма, ₽</th><th scope="col">Доля, %</th><th scope="col">Учёт и действие</th></tr></thead><tbody>
      {sheet.nzpItems.filter(item => showFasteners || !item.isFastener).map(item => {
        const computed = analysis.nzp.items.find(value => value.id === item.id);
        return <tr key={item.id}><th scope="row"><label className="ui-field"><span className="mx-cell-label">Позиция</span><input aria-label={`Название позиции ${item.name}`} disabled={readOnly} value={item.name} onChange={event => { const name = event.currentTarget.value; edit(next => { next.nzpItems.find(value => value.id === item.id)!.name = name; }); }} /></label></th>
          {(['priceRub', 'qtyStart', 'qtyEnd'] as const).map(key => <td key={key}><NumberField label={`${{ priceRub: 'Цена, ₽/шт', qtyStart: 'Начало, шт', qtyEnd: 'Конец, шт' }[key]}: ${item.name}`} fieldKey={`nzp:${item.id}:${key}`} value={item[key]} disabled={readOnly} onCommit={value => onEdit(next => { next.nzpItems.find(row => row.id === item.id)![key] = value; })} /></td>)}
          <td><span className="mx-cell-label">Сумма, ₽: </span>{num(available ? computed?.rowTotalRub : null)}</td><td><span className="mx-cell-label">Доля, %: </span>{num(available ? computed?.sharePct : null)}</td>
          <td><label className="checkbox"><input type="checkbox" disabled={readOnly} checked={item.isFastener} onChange={event => { const checked = event.currentTarget.checked; edit(next => { next.nzpItems.find(value => value.id === item.id)!.isFastener = checked; }); }} />{item.isFastener ? 'Метизы · не входит' : 'Входит'}</label><button type="button" className="ui-button--text" disabled={readOnly} aria-label={`Удалить позицию ${item.name}`} onClick={() => { if (window.confirm(`Удалить позицию «${item.name}»? Действие можно отменить.`)) edit(next => { next.nzpItems = next.nzpItems.filter(value => value.id !== item.id); }); }}>Удалить</button></td></tr>;
      })}{!sheet.nzpItems.length && <tr><td colSpan={7}>Позиции не добавлены. Внесите фактические запасы с бланка.</td></tr>}
      {!!sheet.nzpItems.length && !sheet.nzpItems.some(item => showFasteners || !item.isFastener) && <tr><td colSpan={7}>Все позиции скрыты фильтром метизов. Итог не изменился.</td></tr>}
    </tbody></table></TableRegion>
    {!readOnly && <form className="mx-inline-form" aria-busy={busy} onSubmit={event => { event.preventDefault(); void add(); }}><label className="ui-field">Новая позиция<input required value={newName} maxLength={200} onChange={event => { revision.current = Symbol(); setNewName(event.target.value); }} /></label><label className="checkbox"><input type="checkbox" checked={newFastener} onChange={event => { revision.current = Symbol(); setNewFastener(event.target.checked); }} /> Метизы</label><button type="submit" className="ui-button--primary" disabled={busy}>Добавить позицию</button>{busy && <span role="status">Сохраняется…</span>}</form>}
    <h3>Доля в стоимости НЗП · Без метизов</h3>{available ? (() => {
      const included = analysis.nzp.items.filter(item => item.includedInTotal);
      if (!included.length) return <p className="ui-help">Нет включённых позиций НЗП для построения диаграммы.</p>;
      return <div className="mx-nzp-chart" data-orientation="vertical" role="img" aria-label="Доля позиций в стоимости НЗП без метизов">
        <div className="mx-nzp-yaxis" aria-hidden="true"><span>100 %</span><span>50 %</span><span>0 %</span></div>
        <div className="mx-nzp-stage">
          <div className="mx-yama-gridline" style={{ bottom: '100%' }} aria-hidden="true" />
          <div className="mx-yama-gridline" style={{ bottom: '50%' }} aria-hidden="true" />
          <div className="mx-yama-gridline" style={{ bottom: '0%' }} aria-hidden="true" />
          <div className="mx-nzp-columns">
            {included.map(item => <div className="mx-nzp-col" key={item.id}>
              <div className="mx-nzp-col-track" aria-hidden="true" title={`${item.name}: ${num(item.sharePct)} % (${rub(item.rowTotalRub)})`}>
                <span className="mx-nzp-col-bar" style={{ height: `${Math.max(item.sharePct > 0 ? 2 : 0, Math.min(100, item.sharePct))}%` }}>
                  <strong>{num(item.sharePct)} %</strong>
                </span>
              </div>
              <span className="mx-nzp-col-label" title={item.name}>{item.name}</span>
              <small className="mx-nzp-col-sum">{rub(item.rowTotalRub)}</small>
            </div>)}
          </div>
        </div>
      </div>;
    })() : <p className="ui-help">Доли не показаны: нет актуального расчёта.</p>}
  </section>;
}
