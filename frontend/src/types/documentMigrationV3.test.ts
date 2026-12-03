import { describe, expect, it } from 'vitest';
import { createEmptyProject } from '../data/defaultConfigs';
import { analyzeSheet } from '../engine/analysis';
import { computeInputHash } from '../engine/hash';
import { runToDto } from '../api/runDto';
import { migrateProjectDocument, type ProjectDocument } from './domain';

function versioned(version: number): ProjectDocument {
  const project = createEmptyProject('migration', 'team');
  project.schemaVersion = version;
  project.sheets.forEach(sheet => { sheet.schemaVersion = version; });
  project.version = 7;
  project.syncMetadata = { localRevision: 12, serverVersion: 7, syncState: 'conflict',
    lastSyncedAt: '2026-12-01T00:00:00Z', conflictServerVersion: 9 };
  return project;
}

describe('v3 editable migration without invented inputs', () => {
  it('creates an immediately saveable v3 snapshot with the new engine envelope', () => {
    const project = createEmptyProject('current', 'team');
    const sheet = project.sheets[0]!;
    sheet.shiftConfig.timeUnitConfirmed = true;
    sheet.nodes[0]!.stockQty = 3;
    const dto = runToDto(sheet, analyzeSheet(sheet), project.version);
    expect(dto).toMatchObject({ schema_version: 3, engine_version: '2.2.0-provisional',
      input_snapshot: { schemaVersion: 3 } });
    expect(dto.input_snapshot).not.toHaveProperty('hierarchy');
  });

  it('upgrades v2 labels only, including incomplete finance and invalid draft values', () => {
    const raw = versioned(2);
    const sheet = raw.sheets[0]!;
    delete (sheet.finance as unknown as Record<string, unknown>)['costPeriod'];
    sheet.finance.operatorWageRub = NaN;
    sheet.personnel.workScore = null as unknown as number;
    sheet.nodes[1]!.timeValue = Infinity;
    sheet.nodes[1]!.dependsOnStepIds = [];
    const before = structuredClone(raw);
    const result = migrateProjectDocument(raw);
    const expected = structuredClone(before);
    expected.schemaVersion = 3;
    expected.sheets[0]!.schemaVersion = 3;
    expect(result).toEqual({ document: expected, migrated: true, warnings: [] });
    expect(raw).toEqual(before);
    expect(result.document.syncMetadata).toEqual(before.syncMetadata);
    expect(result.document.sheets[0]).not.toHaveProperty('hierarchy');
    expect(result.document.sheets[0]!.finance).not.toHaveProperty('costPeriod');
  });

  it.each([undefined, { containers: [] }, null])('clones v3 without repairing hierarchy=%j', hierarchy => {
    const raw = versioned(3);
    Object.assign(raw.sheets[0]!, { hierarchy });
    delete (raw.sheets[0]!.finance as unknown as Record<string, unknown>)['costPeriod'];
    const before = structuredClone(raw);
    const result = migrateProjectDocument(raw);
    expect(result).toEqual({ document: before, migrated: false, warnings: [] });
    expect(result.document).not.toBe(raw);
    expect(result.document.sheets[0]).not.toBe(raw.sheets[0]);
    expect(raw).toEqual(before);
  });

  it('retains legacy-only defaults and WIP migration through v1→2→3', () => {
    const raw = versioned(1);
    const sheet = raw.sheets[0]!;
    delete (sheet.finance as unknown as Record<string, unknown>)['costPeriod'];
    Object.assign(sheet, { initialWipByEdge: { 'legacy-edge': 2 } });
    delete sheet.shiftConfig.initialWipByEdge;
    const before = structuredClone(raw);
    const result = migrateProjectDocument(raw);
    expect(result.document.schemaVersion).toBe(3);
    expect(result.document.sheets[0]).toMatchObject({ schemaVersion: 3,
      shiftConfig: { initialWipByEdge: { 'legacy-edge': 2 } }, finance: { costPeriod: 'shift' } });
    expect(result.document.sheets[0]).not.toHaveProperty('initialWipByEdge');
    expect(result.warnings.map(warning => warning.code)).toEqual(['PROVISIONAL_FINANCE_DEFAULTS_APPLIED']);
    expect(result.document.syncMetadata).toEqual(before.syncMetadata);
    expect(raw).toEqual(before);
  });

  it.each([1, 2])('rejects hierarchy smuggled under old schema %i without relabelling', version => {
    const raw = versioned(version);
    Object.assign(raw.sheets[0]!, { hierarchy: { containers: [] } });
    const before = structuredClone(raw);
    expect(() => migrateProjectDocument(raw)).toThrow();
    expect(raw).toEqual(before);
  });

  it.each([[3, 2], [3, 4], [2, 3], [1, 3]])('rejects mixed root=%i / sheet=%i before cloning', (root, sheet) => {
    const raw = versioned(root);
    raw.sheets[0]!.schemaVersion = sheet;
    let reads = 0;
    Object.defineProperty(raw, 'unrelated', { enumerable: true,
      get() { reads++; throw new Error('Must preflight before cloning'); } });
    expect(() => migrateProjectDocument(raw)).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_SCHEMA_VERSION' }));
    expect(reads).toBe(0);
  });

  it('keeps all calculated results equal across the schema upgrade while changing its versioned hash', () => {
    const old = versioned(2);
    old.sheets[0]!.shiftConfig.timeUnitConfirmed = true;
    old.sheets[0]!.nodes[0]!.stockQty = 3;
    const legacy = old.sheets[0]!;
    const current = migrateProjectDocument(old).document.sheets[0]!;
    const { calculationMetadata: previousMetadata, ...previous } = analyzeSheet(legacy);
    const { calculationMetadata: currentMetadata, ...next } = analyzeSheet(current);
    expect(next).toEqual(previous);
    expect(previous.isValid).toBe(true);
    expect(currentMetadata.schemaVersion).toBe(3);
    expect(currentMetadata.inputHash).not.toBe(previousMetadata.inputHash);
  });

  it('keeps hierarchy out of hash, executable graph, full DES trace, Q0 and financial results', () => {
    const project = versioned(3), sheet = project.sheets[0]!;
    sheet.shiftConfig.timeUnitConfirmed = true;
    sheet.nodes[0]!.stockQty = 3;
    const original = analyzeSheet(sheet), digest = computeInputHash(sheet);
    Object.assign(sheet, { hierarchy: { containers: [
      { id: 'P', title: 'Процесс', parentContainerId: null, memberEntityIds: [] },
      { id: 'C', title: 'Участок', parentContainerId: 'P', memberEntityIds: [sheet.nodes[1]!.id] },
    ] } });
    expect(computeInputHash(sheet)).toBe(digest);
    expect(analyzeSheet(sheet)).toEqual(original);
    const dto = runToDto(sheet, original, project.version);
    expect(dto.input_snapshot).toEqual(sheet);
    expect(dto.input_snapshot).not.toBe(sheet);
  });
});
