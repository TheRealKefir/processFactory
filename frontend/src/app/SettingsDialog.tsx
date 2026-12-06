import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ProcessSheet, FinancialConfig, ProjectDocument } from '../types/domain';
import type { SheetSettingsSection } from '../types/workspaceUi';
import { Dialog } from '../components/Dialog';
import { NumericField } from '../components/NumericField';
import './settings.css';

const financeLabels = {
  operatorWageRub: 'Зарплата оператора, ₽', logistWageRub: 'Зарплата логиста, ₽', logistCount: 'Логистов',
  otkWageRub: 'Зарплата ОТК, ₽', otkCount: 'Сотрудников ОТК', prodLeadWageRub: 'Руководитель производства, ₽',
  laborManagerWageRub: 'Менеджер труда, ₽', imprManagerWageRub: 'Менеджер улучшений, ₽', imprManagerCount: 'Менеджеров улучшений',
  areaRatePerSqmRub: 'Аренда за м², ₽', totalAreaSqm: 'Площадь, м²', tableCostRub: 'Стоимость стола, ₽',
  screwdriverCostRub: 'Стоимость шуруповёрта, ₽', screwdriversCount: 'Шуруповёртов',
  materialCostPerUnitRub: 'Материалы на изделие, ₽', fixedOverheadOhrRub: 'Постоянные ОХР, ₽',
  safetyFinePerViolationRub: 'Штраф за нарушение, ₽', revenuePerUnitRub: 'Цена годного изделия, ₽', clientClaimsRub: 'Претензии клиента, ₽',
  shiftCountPerPeriod: 'Смен за период', workingDaysPerPeriod: 'Рабочих дней за период',
  depreciationPeriodShifts: 'Срок амортизации, смен', fixedOverheadAllocationFactor: 'Доля распределения ОХР',
} satisfies Partial<Record<keyof FinancialConfig, string>>;
type FinanceNumber = keyof typeof financeLabels;
const financeGroups: { title: string; keys: FinanceNumber[] }[] = [
  { title: 'Труд', keys: ['operatorWageRub', 'logistWageRub', 'logistCount', 'otkWageRub', 'otkCount', 'prodLeadWageRub', 'laborManagerWageRub', 'imprManagerWageRub', 'imprManagerCount'] },
  { title: 'Площадь и оборудование', keys: ['areaRatePerSqmRub', 'totalAreaSqm', 'tableCostRub', 'screwdriverCostRub', 'screwdriversCount'] },
  { title: 'Материалы и прочее', keys: ['materialCostPerUnitRub', 'fixedOverheadOhrRub', 'safetyFinePerViolationRub', 'revenuePerUnitRub', 'clientClaimsRub'] },
];
const shiftFields = [
  ['durationMin', 'Длительность смены, мин', 1], ['taktSec', 'Такт, с', 1],
  ['targetOutput', 'Целевой выпуск, шт', 0], ['vppLimitMin', 'Лимит ВПП, мин', 0],
  ['qualityYieldPct', 'Качество, %', 0], ['defectUnits', 'Брак, шт', 0], ['reworkUnits', 'Доработка, шт', 0],
] as const;
interface Props {
  section: SheetSettingsSection | 'project';
  sheet: ProcessSheet;
  project: ProjectDocument;
  readOnly: boolean;
  onEdit(fn: (sheet: ProcessSheet) => void): Promise<void>;
  onRename(name: string): void;
  onBaseline(id: string | null): void;
  onClose(): void;
  onDraft(valid: boolean, fieldId?: string): void;
  onSectionChange?(section: SheetSettingsSection): void;
}
function Group({ title, children }: { title: string; children: ReactNode }) {
  return <fieldset className="settings-group"><legend>{title}</legend><div className="settings-fields">{children}</div></fieldset>;
}

/** Presentation groups retain the existing sheet fields, limits and save callbacks. */
export function SettingsDialog({ section, sheet, project, readOnly, onEdit, onRename, onBaseline, onClose, onDraft, onSectionChange }: Props) {
  const [pending, setPending] = useState(0), [error, setError] = useState('');
  const [failedName, setFailedName] = useState<string | null>(null);
  const mounted = useRef(true), nameRevision = useRef(0), pendingCount = useRef(0);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function save(update: (sheet: ProcessSheet) => void, fieldHandlesError = false) {
    pendingCount.current++; setPending(pendingCount.current); setError('');
    try { await onEdit(update); }
    catch (caught) { if (mounted.current) setError(fieldHandlesError ? 'Параметр не сохранён. Введённое значение оставлено в поле.' : caught instanceof Error ? caught.message : 'Не удалось сохранить параметры. Повторите изменение.'); throw caught; }
    finally { pendingCount.current--; if (mounted.current) setPending(pendingCount.current); }
  }
  const change = (update: (sheet: ProcessSheet) => void) => { if (!readOnly) void save(update).catch(() => {}); };
  const financeNumber = (key: FinanceNumber) => <NumericField key={key} label={financeLabels[key]} value={sheet.finance[key]}
    min={['shiftCountPerPeriod', 'workingDaysPerPeriod', 'depreciationPeriodShifts'].includes(key) ? 1 : 0}
    max={key === 'fixedOverheadAllocationFactor' ? 1 : undefined} disabled={readOnly} onValidity={onDraft}
    onCommit={value => save(current => { current.finance[key] = value!; }, true)} />;
  const shiftNumbers = (quality: boolean) => shiftFields.filter(([key]) => ['qualityYieldPct', 'defectUnits', 'reworkUnits'].includes(key) === quality)
    .map(([key, label, min]) => <NumericField key={key} label={label} value={sheet.shiftConfig[key]} min={min}
      max={key === 'qualityYieldPct' ? 100 : undefined} disabled={readOnly} onValidity={onDraft}
      onCommit={value => save(current => { current.shiftConfig[key] = value!; }, true)} />);
  const title = section === 'project' ? 'Настройки проекта' : 'Параметры листа';
  return <Dialog title={title} wide className="settings-dialog" busy={pending > 0} onClose={() => { if (!pendingCount.current) onClose(); }}>
    <div className={section !== 'project' && onSectionChange ? 'settings-layout' : 'settings-layout settings-layout--single'}>
      {section !== 'project' && onSectionChange && <nav className="settings-navigation" aria-label="Разделы параметров листа">
        {([['shift', 'Смена и ресурсы'], ['finance', 'Ставки и учёт']] as const).map(([key, label]) =>
          <button key={key} type="button" className="ui-button ui-button--text" aria-current={section === key ? 'page' : undefined} disabled={pending > 0} onClick={() => onSectionChange(key)}>{label}</button>)}
      </nav>}
      <div className="settings-content">
        <p className="settings-context ui-muted">{section === 'project' ? project.name : `Лист: ${sheet.name}`}</p>
        {readOnly && <p className="ui-alert">Только просмотр. Изменение параметров недоступно для текущей роли.</p>}
        {section === 'project' ? <Group title="Проект и сравнение">
          <label className="field">Название проекта<input disabled={readOnly} maxLength={200} value={project.name} onChange={event => onRename(event.target.value)} /></label>
          <label className="field">Базовый лист для сравнения<select disabled={readOnly} value={project.compareBaselineSheetId ?? ''} onChange={event => onBaseline(event.target.value || null)}><option value="">Не выбран</option>{project.sheets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <p className="ui-help settings-full">Версия документа: {project.version}. Расчётная модель предварительная.</p>
        </Group> : section === 'shift' ? <>
          <Group title="Смена и план">
            <label className="field settings-full">Название смены<input disabled={readOnly} value={failedName ?? sheet.shiftConfig.shiftLabel} onChange={event => {
              const value = event.target.value, revision = ++nameRevision.current; setFailedName(null);
              void save(current => { current.shiftConfig.shiftLabel = value; }).catch(() => { if (mounted.current && revision === nameRevision.current) setFailedName(value); });
            }} /></label>
            {shiftNumbers(false)}
            <label className="checkbox settings-full"><input type="checkbox" disabled={readOnly} checked={sheet.shiftConfig.timeUnitConfirmed} onChange={event => { const checked = event.target.checked; change(current => { current.shiftConfig.timeUnitConfirmed = checked; }); }} />Подтверждаю: время в секундах</label>
          </Group>
          <Group title="Качество">{shiftNumbers(true)}</Group>
          <Group title="Ресурсы и начальные очереди">
            <label className="checkbox settings-full"><input type="checkbox" disabled={readOnly} checked={sheet.shiftConfig.singleSharedLogist} onChange={event => { const checked = event.target.checked; change(current => { current.shiftConfig.singleSharedLogist = checked; }); }} />Общий логист</label>
            <label className="checkbox settings-full"><input type="checkbox" disabled={readOnly} checked={sheet.shiftConfig.initialPipelineWip} onChange={event => { const checked = event.target.checked; change(current => { current.shiftConfig.initialPipelineWip = checked; }); }} />Учитывать начальный задел</label>
            <p className="ui-muted settings-full">Укажите целые комплекты в приёмной очереди перехода. Один флажок не создаёт задел.</p>
            {!sheet.edges.length && <p className="ui-help settings-full">На листе нет переходов для начального НЗП.</p>}
            {sheet.edges.map(edge => {
              const entities = [...sheet.groups, ...sheet.nodes];
              const from = entities.find(item => item.id === edge.from)?.title ?? edge.from;
              const to = entities.find(item => item.id === edge.to)?.title ?? edge.to;
              return <NumericField key={edge.id} label={`${from} → ${to}, переход ${edge.id}, комплектов`} fieldKey={`initialWipByEdge:${edge.id}`}
                value={sheet.shiftConfig.initialWipByEdge?.[edge.id] ?? 0} min={0} integer disabled={readOnly} onValidity={onDraft}
                onCommit={value => save(current => { current.shiftConfig.initialWipByEdge = { ...current.shiftConfig.initialWipByEdge, [edge.id]: value! }; }, true)} />;
            })}
          </Group>
          <Group title="Персонал">{(['workScore', 'teamScore', 'leaderScore', 'idleLimitPct'] as const).map((key, index) =>
            <NumericField key={key} label={['Работа, 0–10', 'Команда, 0–10', 'Руководитель, 0–10', 'Лимит простоя, %'][index]!} value={sheet.personnel[key]}
              min={0} max={key === 'idleLimitPct' ? 100 : 10} disabled={readOnly} onValidity={onDraft}
              onCommit={value => save(current => { current.personnel[key] = value!; }, true)} />)}</Group>
        </> : <>
          <p className="ui-alert ui-alert--provisional">Предварительная модель. Ставки приводятся к одной смене, конечный НЗП показывается отдельно.</p>
          <Group title="Метод учёта">
            <label className="field">Период ставок<select disabled={readOnly} value={sheet.finance.costPeriod} onChange={event => { const value = event.target.value as FinancialConfig['costPeriod']; change(current => { current.finance.costPeriod = value; }); }}><option value="shift">Смена</option><option value="month">Месяц</option><option value="year">Год</option></select></label>
            <label className="field">Учёт затрат<select disabled={readOnly} value={sheet.finance.costAccountingMode} onChange={event => { const value = event.target.value as FinancialConfig['costAccountingMode']; change(current => { current.finance.costAccountingMode = value; }); }}><option value="normalized_period">Нормализованный период</option><option value="rck_stand_provisional">Стенд РЦК (предварительно)</option></select></label>
            <label className="field">Учёт оборудования<select disabled={readOnly} value={sheet.finance.depreciationMode} onChange={event => { const value = event.target.value as FinancialConfig['depreciationMode']; change(current => { current.finance.depreciationMode = value; }); }}><option value="per_period_allocated">Амортизация</option><option value="full_capex_shift_provisional">Полные инвестиции в смену</option><option value="excluded_from_unit_cost">Отдельно от себестоимости</option></select></label>
            <label className="checkbox"><input type="checkbox" disabled={readOnly} checked={sheet.finance.deriveCountsFromGraph} onChange={event => { const checked = event.target.checked; change(current => { current.finance.deriveCountsFromGraph = checked; }); }} />Выводить ресурсы из графа</label>
            {(['shiftCountPerPeriod', 'workingDaysPerPeriod', 'depreciationPeriodShifts', 'fixedOverheadAllocationFactor'] as const).map(financeNumber)}
          </Group>
          {financeGroups.map(group => <Group key={group.title} title={group.title}>{group.keys.map(financeNumber)}</Group>)}
        </>}
        {error && <p role="alert" className="ui-error">{error}</p>}
        <div className="settings-footer"><p className="ui-save-state" data-state={pending ? 'pending' : error ? 'error' : undefined} role="status">{pending ? 'Сохраняется…' : error ? 'Изменение не сохранено' : readOnly ? 'Параметры доступны для просмотра' : 'Изменения сохраняются автоматически'}</p>
          <button type="button" disabled={pending > 0} onClick={onClose}>Закрыть</button></div>
      </div>
    </div>
  </Dialog>;
}
