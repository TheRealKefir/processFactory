import { createEmptyProject } from '../../data/defaultConfigs';
import { migrateProjectDocument, type ProcessSheet } from '../../types/domain';

/** Run current-engine checks on an explicit migrated copy, keeping historical JSON fixtures intact. */
export function currentFixtureSheet(input: ProcessSheet): ProcessSheet {
  return migrateProjectDocument({ ...createEmptyProject('fixture', 'guest'),
    schemaVersion: input.schemaVersion, activeSheetId: input.id, sheets: [input] }).document.sheets[0]!;
}
