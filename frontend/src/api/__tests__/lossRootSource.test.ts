import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../../data/defaultConfigs';
import {
  CURRENT_SCHEMA_VERSION,
  getLossRoot,
  isValidLossRootSource,
  migrateProjectDocument,
  type IshikawaBranch,
  type LossCase8D,
} from '../../types/domain';
import {
  lossFromDto,
  lossToDto,
  projectFromDto,
  type LossDto,
  type LossAnalysis,
  type ProjectDto,
} from '../dto';

const branches: IshikawaBranch[] = ['Люди', 'Оборудование', 'Материалы', 'Методы', 'Среда', 'Измерения'];
const whys = ['Первый why ', 'Второй why', 'Третий why', 'Четвёртый why', 'Пятый why'];
const causes = { Люди: 'Опыт ', Оборудование: 'Стенд', Материалы: 'Комплект', Методы: 'Передача', Среда: 'Участок', Измерения: 'Замер' };

function loss(overrides: Partial<LossCase8D> = {}): LossCase8D {
  return {
    id: 'loss-1', sheetId: 'sheet_1', nodeOrEdgeId: 'edge-1', nodeTitle: 'Переход',
    mudaType: 'Ожидание', observation: 'Ожидание передачи', whys: [...whys], rootWhyIndex: -1,
    ishikawa6M: { ...causes }, d3Containment: '', d5Action: '', targetMetric: 'vpp',
    d8Standardization: '', status: 'draft', ...overrides,
  };
}

function lossDto(analysis: Partial<LossAnalysis> = {}): LossDto {
  return {
    id: 'loss-1', sheet_key: 'sheet_1', node_or_edge_id: 'edge-1', node_title: 'Переход',
    muda_type: 'Ожидание', observation: 'Ожидание передачи', status: 'draft', version: 1,
    updated_at: '2026-11-28T00:00:00Z',
    analysis: {
      whys: [...whys], rootWhyIndex: -1, ishikawa6M: { ...causes }, d3Containment: '',
      d5Action: '', targetMetric: 'vpp', d8Standardization: '', ...analysis,
    },
  };
}

function projectDto(losses: LossCase8D[]): ProjectDto {
  const project = createEmptyProject('project-1', 'team-1', 'Проверка');
  return {
    id: project.id, team_id: project.teamId, name: project.name, template_code: project.templateCode,
    schema_version: project.schemaVersion, active_sheet_id: project.activeSheetId,
    compare_baseline_sheet_id: project.compareBaselineSheetId, version: project.version,
    updated_at: project.updatedAt, sheets: project.sheets, losses,
  };
}

describe('LossCase8D root source contract', () => {
  it.each(branches)('selects %s directly and keeps all five why entries byte-for-byte', branch => {
    const selected = loss({ rootIshikawaBranch: branch });
    const before = structuredClone(selected);

    expect(isValidLossRootSource(selected)).toBe(true);
    expect(getLossRoot(selected)).toEqual({ source: 'ishikawa', branch, text: causes[branch] });
    expect(selected.whys).toEqual(whys);
    expect(selected).toEqual(before);
  });

  it('resolves a why root and treats a blank selected why as no applicable root', () => {
    expect(getLossRoot(loss({ rootWhyIndex: 1 }))).toEqual({ source: 'why', index: 1, text: 'Второй why' });
    expect(getLossRoot(loss({ rootWhyIndex: 0, whys: ['   ', ...whys.slice(1)] }))).toBeNull();
    expect(getLossRoot(loss())).toBeNull();
  });

  it('accepts legacy missing branch and explicit null without adding defaults', () => {
    const legacy = loss();
    delete (legacy as Partial<LossCase8D>).rootIshikawaBranch;
    const absent = migrateProjectDocument({ ...createEmptyProject('project-1', 'team-1'), losses: [legacy] }).document.losses[0]!;
    expect(isValidLossRootSource(absent)).toBe(true);
    expect(Object.hasOwn(absent, 'rootIshikawaBranch')).toBe(false);

    const explicitNull = loss({ rootIshikawaBranch: null });
    expect(isValidLossRootSource(explicitNull)).toBe(true);
    expect(migrateProjectDocument({ ...createEmptyProject('project-1', 'team-1'), losses: [explicitNull] }).document.losses[0])
      .toHaveProperty('rootIshikawaBranch', null);
  });

  it.each([
    ['unknown branch', { rootIshikawaBranch: 'Качество' }],
    ['blank selected branch', { rootIshikawaBranch: 'Методы', ishikawa6M: { ...causes, Методы: '  ' } }],
    ['two selected sources', { rootIshikawaBranch: 'Методы', rootWhyIndex: 1 }],
    ['out-of-range why index', { rootWhyIndex: 5 }],
    ['fractional why index', { rootWhyIndex: 1.5 }],
    ['too many why entries', { whys: [...whys, 'sixth'] }],
    ['non-string why entry', { whys: [1, ...whys.slice(1)] }],
    ['malformed 6M map', { ishikawa6M: { Люди: 'x' } }],
  ])('rejects %s', (_name, overrides) => {
    expect(isValidLossRootSource({ ...loss(), ...overrides })).toBe(false);
  });

  it('round-trips the branch through the standalone loss DTO and emits explicit null for legacy choices', () => {
    for (const branch of branches) {
      const selected = loss({ rootIshikawaBranch: branch });
      const outgoing = lossToDto(selected);
      expect(outgoing.analysis.rootIshikawaBranch).toBe(branch);
      const incoming = lossFromDto({ ...outgoing, id: selected.id, sheet_key: selected.sheetId,
        version: 2, updated_at: '2026-11-28T00:00:00Z' });
      expect(incoming.rootIshikawaBranch).toBe(branch);
      expect(incoming.whys).toEqual(whys);
    }

    expect(lossToDto(loss()).analysis.rootIshikawaBranch).toBeNull();
    expect(lossToDto(loss({ rootWhyIndex: 2 })).analysis.rootIshikawaBranch).toBeNull();
    expect(lossFromDto(lossDto()).rootIshikawaBranch).toBeUndefined();
    expect(lossFromDto(lossDto({ rootIshikawaBranch: null })).rootIshikawaBranch).toBeNull();
  });

  it('rejects malformed standalone DTO root sources', () => {
    expect(() => lossFromDto(lossDto({ rootIshikawaBranch: 'Другое' as IshikawaBranch }))).toThrow(/Некорректный ответ карточки потерь/);
    expect(() => lossFromDto(lossDto({ rootIshikawaBranch: 'Методы', ishikawa6M: { ...causes, Методы: '' } }))).toThrow(/Некорректный ответ карточки потерь/);
    expect(() => lossFromDto(lossDto({ rootIshikawaBranch: 'Методы', rootWhyIndex: 1 }))).toThrow(/Некорректный ответ карточки потерь/);
  });

  it('validates project GET losses and preserves valid root selections without mutation', () => {
    const selected = loss({ rootIshikawaBranch: 'Методы' });
    const legacy = loss();
    delete (legacy as Partial<LossCase8D>).rootIshikawaBranch;
    const dto = projectDto([selected, legacy]);
    const before = structuredClone(dto);
    const restored = projectFromDto(dto);
    expect(restored.losses[0]).toEqual(selected);
    expect(restored.losses[1]).toEqual(legacy);
    expect(Object.hasOwn(restored.losses[1]!, 'rootIshikawaBranch')).toBe(false);
    expect(dto).toEqual(before);

    const malformed = projectDto([loss({ rootIshikawaBranch: 'Методы', rootWhyIndex: 0 })]);
    expect(() => projectFromDto(malformed)).toThrow(/Некорректный ответ проекта/);
  });

  it('migrates a valid selected branch unchanged and rejects malformed root state with its loss path', () => {
    const selected = loss({ rootIshikawaBranch: 'Измерения' });
    const raw = { ...createEmptyProject('project-1', 'team-1'), losses: [selected] };
    const before = structuredClone(raw);
    const migrated = migrateProjectDocument(raw);
    expect(migrated.document.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.document.losses[0]).toEqual(selected);
    expect(raw).toEqual(before);

    expect(() => migrateProjectDocument({ ...raw, losses: [loss({ rootIshikawaBranch: 'Измерения', rootWhyIndex: 0 })] }))
      .toThrow(/losses\[0\]/);
    expect(() => migrateProjectDocument({ ...raw, losses: [loss({ rootIshikawaBranch: 'Методы', ishikawa6M: { ...causes, Методы: '' } })] }))
      .toThrow(/losses\[0\]/);
  });
});
