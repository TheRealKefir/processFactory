import type { ProcessEdge, ProcessNode, StickyNote, WorkstationGroup } from '../types/domain';

/** Detached H1A data; it is not part of the current v2 ProcessSheet document. */
export interface ProcessContainer {
  id: string;
  title: string;
  parentContainerId: string | null;
  memberEntityIds: string[];
}

export interface ProcessHierarchy {
  containers: ProcessContainer[];
}

export interface HierarchySheetInput {
  readonly groups: readonly Readonly<WorkstationGroup>[];
  readonly nodes: readonly Readonly<ProcessNode>[];
  readonly edges: readonly Readonly<ProcessEdge>[];
  readonly stickies: readonly Readonly<StickyNote>[];
  readonly hierarchy?: ProcessHierarchy;
}

export type HierarchyDiagnosticCode =
  | 'HIERARCHY_INVALID_STRUCTURE'
  | 'HIERARCHY_DUPLICATE_ID'
  | 'HIERARCHY_PARENT_CYCLE'
  | 'HIERARCHY_DANGLING_REFERENCE'
  | 'HIERARCHY_DUPLICATE_MEMBERSHIP'
  | 'HIERARCHY_EMPTY_CONTAINER'
  | 'HIERARCHY_LIMIT_EXCEEDED';

export interface HierarchyDiagnostic {
  code: HierarchyDiagnosticCode;
  messageRu: string;
  fieldPath: string;
  entityIds: string[];
}

export interface HierarchyValidationResult {
  isValid: boolean;
  diagnostics: HierarchyDiagnostic[];
}

export type HierarchyFocus =
  | { kind: 'sheet' }
  | { kind: 'container'; containerId: string }
  | { kind: 'group'; groupId: string };

export interface BoundaryPort {
  id: string;
  ownerKind: 'container' | 'group';
  ownerId: string;
  direction: 'in' | 'out';
  edgeId: string;
}

export type HierarchyEndpoint =
  | { kind: 'entity'; entityId: string }
  | { kind: 'port'; portId: string };

export interface HierarchyMaterialLink {
  edgeId: string;
  from: HierarchyEndpoint;
  to: HierarchyEndpoint;
}

export interface HierarchyProjection {
  isValid: boolean;
  focus: HierarchyFocus;
  entities: Array<{ id: string; kind: 'container' | 'entity' | 'step' }>;
  ports: BoundaryPort[];
  materialLinks: HierarchyMaterialLink[];
  stepDependencies: Array<{
    id: string;
    fromStepId: string;
    toStepId: string;
    source: 'explicit' | 'implicit';
  }>;
  edgeCoverage: Array<{
    edgeId: string;
    visibility: 'visible' | 'internal' | 'outside' | 'navigation' | 'invalid';
  }>;
  diagnostics: HierarchyDiagnostic[];
}

export type HierarchyIntent =
  | { kind: 'create'; id: string; title: string; parentContainerId: string | null; memberEntityIds: readonly string[] }
  | { kind: 'rename'; containerId: string; title: string }
  | { kind: 'replace_membership'; containerId: string; memberEntityIds: readonly string[] }
  | { kind: 'reparent'; containerId: string; parentContainerId: string | null }
  | { kind: 'dissolve'; containerId: string };

export type HierarchyPatch =
  | { kind: 'set'; hierarchy: ProcessHierarchy }
  | { kind: 'remove' };

export interface HierarchyPlan {
  patch: HierarchyPatch;
  dissolveIds: string[];
  membershipDelta: Array<{
    entityId: string;
    fromContainerId: string | null;
    toContainerId: string | null;
  }>;
}

/** A ready patch is pure data, never proof of a durable application or permission. */
export type HierarchyCommandResult =
  | { status: 'rejected'; reason: 'input' | 'intent' | 'confirmation'; diagnostics: HierarchyDiagnostic[] }
  | { status: 'noop' }
  | { status: 'confirmation_required'; plan: HierarchyPlan }
  | { status: 'ready'; plan: HierarchyPlan };
