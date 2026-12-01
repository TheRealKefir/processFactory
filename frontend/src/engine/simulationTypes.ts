import type {
  ComputedShiftMark, EdgeBufferHistory, NormalizedGraph, PersonnelMetrics, SimulationResult,
  StationMetrics, ValidationDiagnostic,
} from '../types/domain';

export interface FiniteSimulationOptions {
  sourceUnitsById: Readonly<Record<string, number>>;
  horizonSec?: number;
}

export interface OutputRecord {
  unitId: string;
  outputId: string;
  timeSec: number;
  enteredAtSec: number;
  leadTimeSec: number;
  status: 'good' | 'defect' | 'rework';
}

export interface SimulationTraceRecord {
  timeSec: number;
  eventSequence: number;
  entityId: string;
  type: 'process_start' | 'process_end' | 'blocked' | 'released'
    | 'transport_start' | 'transport_arrive' | 'output';
  unitId?: string;
  quantity?: number;
  resourceId?: string;
}

export interface SimulationRun {
  simulation: SimulationResult;
  stationMetrics: StationMetrics[];
  marks: ComputedShiftMark[];
  personnel: PersonnelMetrics;
  diagnostics: ValidationDiagnostic[];
  outputs: OutputRecord[];
  trace: SimulationTraceRecord[];
  remainingByEdge: Record<string, number>;
}

export interface SimulationSettings {
  graph: NormalizedGraph;
  sourceUnits: ReadonlyMap<string, number>;
  initialWip: ReadonlyMap<string, number>;
  horizonSec: number;
  logistCapacity: number;
  diagnostics: ValidationDiagnostic[];
}

export interface ServiceInterval { start: number; end: number }
export interface RuntimeResult {
  edgeBufferHistory: EdgeBufferHistory;
  completed: boolean;
  stalled: boolean;
  outputs: Omit<OutputRecord, 'status'>[];
  trace: SimulationTraceRecord[];
  remainingByEdge: Record<string, number>;
  serviceByStation: Map<string, ServiceInterval[]>;
  processedByStation: Map<string, number>;
  logistIntervals: ServiceInterval[];
  nvaTimeSec: number;
}
