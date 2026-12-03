import { describe, expect, it, vi } from 'vitest';
import {
  CURRENT_ENGINE_VERSION,
  CURRENT_SCHEMA_VERSION,
  migrateProjectDocument,
  type LossCase8D,
  type ProcessSheet,
} from '../../types/domain';
import {
  createDefaultFinancialConfig,
  createDefaultShiftConfig,
  createEmptyProject,
  createEmptySheet,
  DEFAULT_SAFETY_VIOLATIONS,
} from '../../data/defaultConfigs';
import serialAndBranchingFixture from './fixtures/serial_and_branching.fixture.json';
import bottleneckAndBatchFixture from './fixtures/bottleneck_and_batch.fixture.json';
import { currentFixtureSheet } from './fixtureMigration';

describe('Task 1: Канонические типы, миграции, фабрики пустых проектов и фикстуры', () => {
  it('миграция JSON работает без браузерных глобальных функций и не меняет исходный документ', () => {
    const original = createEmptyProject('project', 'team', 'Проект');
    vi.stubGlobal('structuredClone', undefined);
    try {
      const migrated = migrateProjectDocument(original).document;
      migrated.sheets[0]!.nodes[0]!.title = 'Новое название';
      migrated.sheets[0]!.shiftConfig.controlMarkMinutes!.push(99);
      expect(original.sheets[0]!.nodes[0]!.title).toBe('Склад');
      expect(original.sheets[0]!.shiftConfig.controlMarkMinutes).not.toContain(99);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it.each([NaN, Infinity, -Infinity, undefined, null, '', -1])(
    'миграция сохраняет невалидный числовой ввод %s для последующей валидации',
    (value) => {
      const project = createEmptyProject('project', 'team', 'Проект');
      const sheet = project.sheets[0]!;
      const raw = {
        ...project,
        sheets: [{ ...sheet, finance: { ...sheet.finance, operatorWageRub: value } }],
      };

      expect(migrateProjectDocument(raw).document.sheets[0]!.finance.operatorWageRub).toBe(value);
    },
  );

  it('миграция отклоняет циклический объект с понятной ошибкой', () => {
    const raw: Record<string, unknown> = { sheets: [] };
    raw['self'] = raw;

    expect(() => migrateProjectDocument(raw)).toThrow(/циклическ/i);
  });

  it('миграция отклоняет вложенные объекты вне формата документа', () => {
    const raw = { ...createEmptyProject('project', 'team', 'Проект'), extra: new Date(0) };

    expect(() => migrateProjectDocument(raw)).toThrow(/формат.*документ/i);
  });

  it('экспортирует канонические версии схемы и ядра', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(3);
    expect(CURRENT_ENGINE_VERSION).toBe('2.2.0-provisional');
  });

  it('DEFAULT_SAFETY_VIOLATIONS содержит ровно 8 стандартных пунктов ОТ из §3.5', () => {
    expect(DEFAULT_SAFETY_VIOLATIONS).toHaveLength(8);
    for (const item of DEFAULT_SAFETY_VIOLATIONS) {
      expect(item.id.length).toBeGreaterThan(0);
      expect(item.title.length).toBeGreaterThan(0);
      expect(item.count).toBe(0);
    }
    expect(DEFAULT_SAFETY_VIOLATIONS.map((v) => v.title)).toContain(
      'Работа без СИЗов (перчатки, очки, кепка)',
    );
    expect(DEFAULT_SAFETY_VIOLATIONS.map((v) => v.title)).toContain(
      'Подвижность (ножки не закреплены) рабочих столов',
    );
  });

  it('createEmptySheet создаёт лист со схемой v3, неподтверждёнными секундами и раздельными timeValue/timeUnit', () => {
    const sheet = createEmptySheet('sheet_1', 'Новый лист');

    expect(sheet.id).toBe('sheet_1');
    expect(sheet.name).toBe('Новый лист');
    expect(sheet.schemaVersion).toBe(3);
    expect(sheet.shiftConfig.timeUnitConfirmed).toBe(false);
    expect(sheet.safety.violations).toHaveLength(8);
    expect(sheet.finance.costAccountingMode).toBe('normalized_period');
    expect(sheet.finance.costPeriod).toBe('shift');
    expect(sheet.testDivZeroMode).toBe(false);

    const kinds = sheet.nodes.map((n) => n.kind);
    expect(kinds).toContain('warehouse');
    expect(kinds).toContain('output');
    expect(sheet.edges.length).toBeGreaterThanOrEqual(1);
    for (const edge of sheet.edges) {
      expect('timeValue' in edge).toBe(true);
      expect('timeUnit' in edge).toBe(true);
      expect(edge.batchSize).toBeGreaterThanOrEqual(1);
    }
  });

  it('createEmptyProject создаёт валидный ProjectDocument с templateCode="custom"', () => {
    const project = createEmptyProject('proj-1', 'team-1', 'Мой процесс');

    expect(project.id).toBe('proj-1');
    expect(project.teamId).toBe('team-1');
    expect(project.name).toBe('Мой процесс');
    expect(project.templateCode).toBe('custom');
    expect(project.schemaVersion).toBe(3);
    expect(project.sheets).toHaveLength(1);
    expect(project.activeSheetId).toBe(project.sheets[0]?.id);
    expect(project.compareBaselineSheetId).toBeNull();
    expect(project.losses).toEqual([]);
    expect(project.version).toBe(1);
  });

  it('фабрики создают изолированные копии без разделяемого мутабельного состояния', () => {
    const shiftA = createDefaultShiftConfig();
    const shiftB = createDefaultShiftConfig();
    shiftA.controlMarkMinutes?.push(99);
    expect(shiftB.controlMarkMinutes).not.toContain(99);

    const finA = createDefaultFinancialConfig();
    const finB = createDefaultFinancialConfig();
    finA.operatorWageRub = 99999;
    expect(finB.operatorWageRub).not.toBe(99999);
  });

  it('migrateProjectDocument переносит документ v1 через v2 в v3, переносит корневой initialWipByEdge и применяет legacy дефолты с предупреждением', () => {
    const legacyDoc = {
      id: 'legacy-proj',
      teamId: 'team-1',
      name: 'Старый проект',
      templateCode: 'custom',
      activeSheetId: 's1',
      compareBaselineSheetId: null,
      version: 3,
      updatedAt: '2026-11-01T10:00:00Z',
      losses: [],
      sheets: [
        {
          id: 's1',
          name: 'Смена 1',
          viewLevel: 'stations',
          initialWipByEdge: { e1: 2 },
          shiftConfig: {
            shiftLabel: 'Смена 1',
            durationMin: 20,
            taktSec: 120,
            targetOutput: 10,
            vppLimitMin: 10,
            timeUnitConfirmed: false,
            qualityYieldPct: 100,
            reworkUnits: 0,
            defectUnits: 0,
            initialPipelineWip: true,
            singleSharedLogist: true,
            marksMode: 'auto',
          },
          groups: [],
          nodes: [
            { id: 'w1', kind: 'warehouse', title: 'Склад', x: 0, y: 0, timeValue: 0, timeUnit: 'сек', staff: 0, overheadRub: 0, locked: false },
            { id: 'o1', kind: 'output', title: 'Выпуск', x: 200, y: 0, timeValue: 0, timeUnit: 'сек', staff: 0, overheadRub: 0, locked: false },
          ],
          edges: [
            { id: 'e1', from: 'w1', to: 'o1', method: 'Вручную', timeValue: 2, timeUnit: 'сек', batchSize: 1, costRub: 0 },
          ],
          stickies: [],
          manualMarks: [],
          nzpItems: [],
          safety: { accidentsCount: 0, nearMissCount: 0, violations: [] },
          personnel: { workScore: 8, teamScore: 8, leaderScore: 8, idleLimitPct: 10 },
          finance: {
            operatorWageRub: 15000,
            logistWageRub: 17000,
            logistCount: 1,
            otkWageRub: 8000,
            otkCount: 1,
            prodLeadWageRub: 40000,
            laborManagerWageRub: 25000,
            imprManagerWageRub: 20000,
            imprManagerCount: 2,
            areaRatePerSqmRub: 1800,
            totalAreaSqm: 10,
            tableCostRub: 6000,
            screwdriverCostRub: 12000,
            screwdriversCount: 1,
            materialCostPerUnitRub: 15000,
            fixedOverheadOhrRub: 95000,
            safetyFinePerViolationRub: 2000,
            revenuePerUnitRub: 70000,
            clientClaimsRub: 0,
          },
          testDivZeroMode: false,
        },
      ],
    };

    const result = migrateProjectDocument(legacyDoc);
    expect(result.migrated).toBe(true);
    expect(result.document.schemaVersion).toBe(3);
    const sheet = result.document.sheets[0] as ProcessSheet & { initialWipByEdge?: unknown };
    expect(sheet.schemaVersion).toBe(3);
    expect(sheet.shiftConfig.initialWipByEdge).toEqual({ e1: 2 });
    expect('initialWipByEdge' in sheet).toBe(false);
    expect(sheet.finance.costPeriod).toBe('shift');
    expect(sheet.finance.costAccountingMode).toBe('normalized_period');
    expect(sheet.finance.depreciationPeriodShifts).toBe(1);
    expect(result.warnings.some((w) => w.code === 'PROVISIONAL_FINANCE_DEFAULTS_APPLIED')).toBe(true);
  });

  it('миграция сохраняет 6M-источник корня и все исходные why без переписывания', () => {
    const project = createEmptyProject('root-source', 'team-1', 'Проект');
    const selected: LossCase8D = {
      id: 'loss-6m', sheetId: project.sheets[0]!.id, nodeOrEdgeId: project.sheets[0]!.edges[0]!.id,
      nodeTitle: 'Переход', mudaType: 'Ожидание', observation: 'Наблюдение',
      whys: ['Почему 1 ', 'Почему 2', 'Почему 3', 'Почему 4', 'Почему 5'], rootWhyIndex: -1,
      rootIshikawaBranch: 'Методы',
      ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: 'Нет правила передачи ', Среда: '', Измерения: '' },
      d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft',
    };
    project.losses = [selected];
    const before = structuredClone(project);

    const migrated = migrateProjectDocument(project).document;

    expect(migrated.losses[0]).toEqual(selected);
    expect(migrated.losses[0]!.whys).toEqual(before.losses[0]!.whys);
    expect(project).toEqual(before);
  });

  it('миграция отклоняет некорректный источник 6M с путём карточки', () => {
    const project = createEmptyProject('root-source-invalid', 'team-1', 'Проект');
    const loss = {
      id: 'loss-invalid', sheetId: project.sheets[0]!.id, nodeOrEdgeId: project.sheets[0]!.edges[0]!.id,
      nodeTitle: 'Переход', mudaType: 'Ожидание', observation: 'Наблюдение', whys: [], rootWhyIndex: -1,
      rootIshikawaBranch: 'Методы', ishikawa6M: { Люди: '', Оборудование: '', Материалы: '', Методы: '  ', Среда: '', Измерения: '' },
      d3Containment: '', d5Action: '', targetMetric: 'vpp', d8Standardization: '', status: 'draft',
    };

    expect(() => migrateProjectDocument({ ...project, losses: [loss] })).toThrow(/losses\[0\]/);
  });

  it('сохраняет исходные v2/engine2.1 фикстуры, мигрируя только копию для current engine', () => {
    for (const fixture of [serialAndBranchingFixture, bottleneckAndBatchFixture]) {
      expect(fixture.schemaVersion).toBe(2);
      expect(fixture.engineVersion).toBe('2.1.0-provisional');
      expect(fixture.status).toBe('PROVISIONAL_HYPOTHESIS');
      expect(fixture.inputSheet.schemaVersion).toBe(2);
      expect(fixture.inputSheet.nodes.length).toBeGreaterThan(0);
      expect(fixture.inputSheet.edges.length).toBeGreaterThan(0);
      const before = structuredClone(fixture);
      const current = currentFixtureSheet(fixture.inputSheet as ProcessSheet);
      expect(current.schemaVersion).toBe(3);
      expect(current.nodes).toEqual(fixture.inputSheet.nodes);
      expect(current.nodes).not.toBe(fixture.inputSheet.nodes);
      expect(fixture).toEqual(before);
    }
  });
});
