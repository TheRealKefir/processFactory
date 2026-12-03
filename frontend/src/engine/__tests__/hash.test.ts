import { describe, expect, it } from 'vitest';
import { createEmptySheet } from '../../data/defaultConfigs';
import type { ProcessSheet } from '../../types/domain';
import { computeInputHash, sha256 } from '../hash';

describe('pure synchronous SHA-256', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ])('matches a published digest for %j', (input, expected) => {
    expect(sha256(input)).toBe(expected);
  });

  // Digests were independently verified with Node's crypto implementation outside this suite.
  it.each([
    ['Привет, завод 🔧', '96e9b7ebe7984703639486b65e2c18b316b596a7616daff0ca90c5bf1b404307'],
    ['a'.repeat(64), 'ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb'],
    ['a'.repeat(1000), '41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3'],
    ['\ud800', '83d544ccc223c057d2bf80d3f2a32982c32c3c0db8e2674820da5064783fb097'],
  ])('matches a fixed UTF-8 digest including multiblock and unicode input (%#)', (input, expected) => {
    expect(sha256(input)).toBe(expected);
  });
});

describe('computeInputHash', () => {
  it('returns a deterministic synchronous 64-character digest without mutating inputs', () => {
    const sheet = createEmptySheet('one'); const before = structuredClone(sheet);
    const digest = computeInputHash(sheet);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(computeInputHash(sheet)).toBe(digest);
    expect(sheet).toEqual(before);
  });

  it('ignores sheet identity, labels, view level, positions, group dimensions and sticky notes', () => {
    const sheet = createEmptySheet('one'); const original = computeInputHash(sheet);
    sheet.id = 'other'; sheet.name = 'Другая подпись'; sheet.viewLevel = 'steps';
    sheet.shiftConfig.shiftLabel = 'Новая подпись смены';
    for (const node of sheet.nodes) { node.x += 90; node.y -= 30; node.title = 'Подпись'; }
    sheet.stickies.push({ id: 'sticky', x: 0, y: 0, text: 'Комментарий' });
    expect(computeInputHash(sheet)).toBe(original);
  });

  it('ignores group visual fields and storage order and canonicalizes map keys', () => {
    const sheet = createEmptySheet('one');
    sheet.groups.push({ id: 'g', kind: 'workstation', title: 'Группа', code: 'РМ1', x: 0, y: 0, w: 100, h: 100, staff: 1, tableCostRub: 0, equipmentCostRub: 0, areaSqm: 1, locked: false });
    sheet.shiftConfig.initialWipByEdge = { b: 1, a: 2 };
    const original = computeInputHash(sheet);
    Object.assign(sheet.groups[0]!, { x: 100, y: -10, w: 500, h: 10, collapsed: true, title: 'Метка', code: 'Метка' });
    sheet.nodes.reverse(); sheet.edges.reverse(); sheet.groups.reverse();
    sheet.shiftConfig.initialWipByEdge = { a: 2, b: 1 };
    expect(computeInputHash(sheet)).toBe(original);
  });

  it.each([
    (sheet: ProcessSheet) => { sheet.nodes[1]!.timeValue = 99; },
    (sheet: ProcessSheet) => { sheet.edges[0]!.batchSize = 2; },
    (sheet: ProcessSheet) => { sheet.nodes[1]!.staff = 3; },
    (sheet: ProcessSheet) => { sheet.nodes[1]!.assignedStaffIds = ['operator']; },
    (sheet: ProcessSheet) => { sheet.nodes[1]!.requiredSkill = 'Сборщик'; },
    (sheet: ProcessSheet) => { sheet.nodes[1]!.locked = true; },
    (sheet: ProcessSheet) => { sheet.finance.operatorWageRub += 1; },
    (sheet: ProcessSheet) => { sheet.shiftConfig.timeUnitConfirmed = true; },
    (sheet: ProcessSheet) => { sheet.shiftConfig.initialWipByEdge = { edge: 1 }; },
    (sheet: ProcessSheet) => { sheet.schemaVersion += 1; },
  ])('retains calculation, optimization and resource inputs (%#)', (mutate) => {
    const sheet = createEmptySheet('one'); const original = computeInputHash(sheet); mutate(sheet);
    expect(computeInputHash(sheet)).not.toBe(original);
  });

  it('distinguishes invalid numeric values from missing values', () => {
    const sheet = createEmptySheet('one'); sheet.nodes[1]!.timeValue = null;
    const missing = computeInputHash(sheet);
    sheet.nodes[1]!.timeValue = NaN; const notNumber = computeInputHash(sheet);
    sheet.nodes[1]!.timeValue = Infinity; const infinite = computeInputHash(sheet);
    expect(new Set([missing, notNumber, infinite]).size).toBe(3);
  });

  it('preserves the historical v2/engine2.1 golden with its explicit version context', () => {
    // Independently verified with Python hashlib SHA-256 over canonical JSON, engineVersion 2.1.
    const input = {
      schemaVersion: 2, groups: [], nodes: [], edges: [], shiftConfig: {}, manualMarks: [],
      nzpItems: [], safety: {}, personnel: {}, finance: {}, testDivZeroMode: false,
    } as unknown as ProcessSheet;
    expect(computeInputHash(input, '2.1.0-provisional')).toBe('6a8ab9daabeb5fea31f37140acb8e917d9f4e27e0b67902867b8dd1837c27e6a');
  });

  it('includes the current v3/engine2.2 envelope in a separately verified golden', () => {
    // Independently computed with Python hashlib over sorted compact JSON.
    const input = {
      schemaVersion: 3, groups: [], nodes: [], edges: [], shiftConfig: {}, manualMarks: [],
      nzpItems: [], safety: {}, personnel: {}, finance: {}, testDivZeroMode: false,
    } as unknown as ProcessSheet;
    expect(computeInputHash(input)).toBe('82522dda851e0a0dd17134905c451e7f954b241954d1d3715d4e75f8decc42b5');
  });
});
