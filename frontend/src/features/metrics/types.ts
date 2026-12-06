import type { ApiClient } from '../../api/client';
import type { Role } from '../../api/dto';
import type { LossCase8D, ProcessSheet, ProjectDocument, SheetAnalysisResult } from '../../types/domain';
import type { LossDraftState, NumericDraft } from './primitives';
import type { SheetEditScope } from '../../store/hierarchyEditing';
import type { SheetSettingsSection } from '../../types/workspaceUi';

export type MetricsTab = 'summary' | 'shift' | 'losses';
export interface LossPanelViewState {
  allSheets: boolean; step: number; method: 'whys' | 'ishikawa';
  recordOpen?: boolean; search?: string; journalScrollTop?: number;
}
export interface MetricsDraftCache {
  numeric: Map<string, NumericDraft>;
  losses: Map<string, LossDraftState>;
  pending?: Map<string, number>;
  lossViews?: Map<string, LossPanelViewState>;
}
export interface MetricsViewProps {
  onOpenSheetSettings?(section: SheetSettingsSection): void;
  project: ProjectDocument;
  sheet: ProcessSheet;
  analysis: SheetAnalysisResult;
  analyses: Record<string, SheetAnalysisResult>;
  readOnly: boolean;
  recoveryReadOnly?: boolean;
  role: Role | 'guest';
  online: boolean;
  api: ApiClient;
  editScope?: SheetEditScope;
  onEdit(update: (sheet: ProcessSheet) => void, scope?: SheetEditScope): Promise<void>;
  onSheetChange(id: string): void;
  onBack(): void;
  onFocus(id: string, sheetId?: string): void;
  onSaveLoss(loss: LossCase8D): Promise<void>;
  onDeleteLoss(id: string): Promise<void>;
  onAddSheet(sheet: ProcessSheet): Promise<void>;
  onSetBaseline(id: string): Promise<void>;
  onSync(): Promise<void>;
  onSaveRun(): Promise<{ id: string }>;
  initialLossEntityId?: string;
  initialLossId?: string;
  activeTab?: MetricsTab;
  activeSlice?: string;
  onSliceChange?(slice: string): void;
  onTabChange?(tab: MetricsTab): void;
  onDraftValidityChange?(valid: boolean): void;
  onReloadSafetyChange?(scope: string, safe: boolean): void;
  draftCache?: MetricsDraftCache;
}
