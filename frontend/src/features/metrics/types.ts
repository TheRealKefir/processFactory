import type { ApiClient } from '../../api/client';
import type { Role } from '../../api/dto';
import type { LossCase8D, ProcessSheet, ProjectDocument, SheetAnalysisResult } from '../../types/domain';
import type { LossDraftState, NumericDraft } from './primitives';

export type MetricsTab = 'summary' | 'shift' | 'losses';
export interface LossPanelViewState { allSheets: boolean; step: number; method: 'whys' | 'ishikawa' }
export interface MetricsDraftCache {
  numeric: Map<string, NumericDraft>;
  losses: Map<string, LossDraftState>;
  pending?: Map<string, number>;
  lossViews?: Map<string, LossPanelViewState>;
}
export interface MetricsViewProps {
  project: ProjectDocument;
  sheet: ProcessSheet;
  analysis: SheetAnalysisResult;
  analyses: Record<string, SheetAnalysisResult>;
  readOnly: boolean;
  role: Role | 'guest';
  online: boolean;
  api: ApiClient;
  onEdit(update: (sheet: ProcessSheet) => void): Promise<void>;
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
