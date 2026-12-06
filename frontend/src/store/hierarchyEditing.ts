import { validateHierarchy } from '../hierarchy/validation';
import type { OwnerKey } from '../storage/indexedDb';
import type { ProcessSheet, ProjectDocument } from '../types/domain';

/** A preview belongs to one owner generation and an exact durable project revision. */
export interface SheetEditScope {
  readonly ownerKey: OwnerKey;
  readonly generation: number;
  readonly projectId: string;
  readonly sheetId: string;
  readonly localRevision: number;
}

export interface DurableSheetSnapshot {
  projectVersion: number;
  localRevision: number;
  sheet: ProcessSheet;
}

export class SheetEditError extends Error {
  constructor(readonly code: 'STALE_SHEET_EDIT' | 'SHEET_READ_ONLY' | 'INVALID_HIERARCHY', message: string) {
    super(message);
    this.name = 'SheetEditError';
  }
}

/** Invalid imported H is retained for recovery; ordinary edits must not write through it. */
export function assertEditableHierarchy(project: ProjectDocument): void {
  for (const sheet of project.sheets) {
    const validation = validateHierarchy(sheet);
    if (!validation.isValid) throw new SheetEditError('INVALID_HIERARCHY',
      `Иерархия листа «${sheet.name}» некорректна. Доступны просмотр и экспорт исходного документа. ${validation.diagnostics[0]?.messageRu ?? ''}`);
  }
}
