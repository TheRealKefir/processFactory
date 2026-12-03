import { describe, expect, it } from 'vitest';
import { createEmptyProject, createEmptySheet } from '../data/defaultConfigs';
import { migrateProjectDocument } from './domain';

function documentWithVersions(rootVersion: unknown, sheetVersions: readonly unknown[]) {
  return {
    ...createEmptyProject('version-gate', 'team'),
    schemaVersion: rootVersion,
    sheets: sheetVersions.map((schemaVersion, index) => ({
      ...createEmptySheet(`sheet-${index + 1}`),
      schemaVersion,
    })),
  };
}

describe('document schema version preflight through public migration', () => {
  it.each([4, 99])('rejects future root version %s without normalizing the source', version => {
    const raw = documentWithVersions(version, [2]);
    const before = structuredClone(raw);

    expect(() => migrateProjectDocument(raw)).toThrowError(expect.objectContaining({
      code: 'UNSUPPORTED_SCHEMA_VERSION', fieldPath: 'schemaVersion',
      receivedVersion: version, supportedVersions: [1, 2, 3],
    }));
    expect(raw).toEqual(before);
  });

  it('checks every sheet before normalizing any supported sheet', () => {
    const raw = documentWithVersions(2, [2, 3]);
    const before = structuredClone(raw);

    expect(() => migrateProjectDocument(raw)).toThrowError(expect.objectContaining({
      code: 'UNSUPPORTED_SCHEMA_VERSION', fieldPath: 'sheets[1].schemaVersion',
      receivedVersion: 3, supportedVersions: [2],
    }));
    expect(raw).toEqual(before);
  });

  it.each([0, -1, 1.5, '2', null, NaN, Infinity, false])(
    'rejects malformed root schemaVersion %s', schemaVersion => {
      expect(() => migrateProjectDocument(documentWithVersions(schemaVersion, [2])))
        .toThrowError(expect.objectContaining({
          code: 'UNSUPPORTED_SCHEMA_VERSION', fieldPath: 'schemaVersion', receivedVersion: schemaVersion,
        }));
    },
  );

  it.each([0, -1, 1.5, '2', null, NaN, Infinity, false])(
    'rejects malformed sheet schemaVersion %s', schemaVersion => {
      expect(() => migrateProjectDocument(documentWithVersions(2, [schemaVersion])))
        .toThrowError(expect.objectContaining({
          code: 'UNSUPPORTED_SCHEMA_VERSION', fieldPath: 'sheets[0].schemaVersion', receivedVersion: schemaVersion,
        }));
    },
  );

  it.each([
    { root: 2, sheet: undefined, supported: [2] },
    { root: 2, sheet: 1, supported: [2] },
    { root: 1, sheet: 2, supported: [1] },
    { root: undefined, sheet: 2, supported: [1] },
    { root: 3, sheet: undefined, supported: [3] },
    { root: 3, sheet: 2, supported: [3] },
    { root: 3, sheet: 4, supported: [3] },
  ])('rejects mixed root=$root / sheet=$sheet versions', ({ root, sheet, supported }) => {
    expect(() => migrateProjectDocument(documentWithVersions(root, [sheet])))
      .toThrowError(expect.objectContaining({
        code: 'UNSUPPORTED_SCHEMA_VERSION', fieldPath: 'sheets[0].schemaVersion',
        receivedVersion: sheet, supportedVersions: supported,
      }));
  });

  it.each([
    { root: undefined, sheets: [undefined, 1] },
    { root: 1, sheets: [1, undefined] },
    { root: 2, sheets: [2, 2] },
    { root: 3, sheets: [3, 3] },
  ])('preserves supported root=$root / sheets=$sheets sources', ({ root, sheets }) => {
    const raw = documentWithVersions(root, sheets);
    const before = structuredClone(raw);
    const result = migrateProjectDocument(raw);

    expect(result.document.schemaVersion).toBe(3);
    expect(result.document.sheets.map(sheet => sheet.schemaVersion)).toEqual([3, 3]);
    expect(result.migrated).toBe(root !== 3);
    expect(raw).toEqual(before);
  });

  it('supports actually absent legacy version fields', () => {
    const raw = createEmptyProject('legacy', 'team') as unknown as Record<string, unknown>;
    const sheets = raw['sheets'] as Array<Record<string, unknown>>;
    delete raw['schemaVersion'];
    delete sheets[0]!['schemaVersion'];

    expect(migrateProjectDocument(raw).document.schemaVersion).toBe(3);
    expect(raw).not.toHaveProperty('schemaVersion');
    expect(sheets[0]).not.toHaveProperty('schemaVersion');
  });

  it.each([NaN, Infinity, -Infinity, undefined, null, '', -1])(
    'keeps unrelated invalid numeric draft %s unchanged', value => {
      const raw = createEmptyProject('draft', 'team');
      const sheet = raw.sheets[0]!;
      const input = { ...raw, sheets: [{ ...sheet, finance: { ...sheet.finance, operatorWageRub: value } }] };

      expect(migrateProjectDocument(input).document.sheets[0]!.finance.operatorWageRub).toBe(value);
      expect(input.sheets[0]!.finance.operatorWageRub).toBe(value);
    },
  );

  it.each(['root', 'later sheet'] as const)('rejects future %s before cloning unrelated properties', location => {
    const raw = documentWithVersions(location === 'root' ? 4 : 3, location === 'root' ? [3] : [3, 4]);
    let poisonReads = 0;
    Object.defineProperty(raw.sheets[0]!, 'unrelatedDraft', {
      enumerable: true,
      get() { poisonReads++; throw new Error('Clone inspected an unrelated draft.'); },
    });

    expect(() => migrateProjectDocument(raw)).toThrowError(expect.objectContaining({
      code: 'UNSUPPORTED_SCHEMA_VERSION',
      fieldPath: location === 'root' ? 'schemaVersion' : 'sheets[1].schemaVersion',
    }));
    expect(poisonReads).toBe(0);
  });
});
