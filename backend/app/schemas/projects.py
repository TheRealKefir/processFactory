"""ProcessDocument schema uses canonical camelCase fields inside sheets."""

from datetime import datetime
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import BaseModel, Field, TypeAdapter, field_validator, model_validator

from app.schemas.common import DocumentModel, Key, WriteModel
from app.schemas.hierarchy import ProcessHierarchy, validate_hierarchy
from app.schemas.losses import LossDocument

Nonnegative = Annotated[float, Field(ge=0)]
Count = Annotated[int, Field(ge=0)]
TimeUnit = Literal["сек", "мин"] | None
Mode = Literal["serial", "parallel_independent", "parallel_split"]
CycleSource = Literal["steps_sum", "measured_elapsed", "parallel_split_confirmed"]


class ShiftConfig(DocumentModel):
    shiftLabel: str = Field(min_length=1, max_length=120)
    durationMin: int = Field(gt=0, le=2_147_483_647)
    taktSec: int = Field(gt=0, le=2_147_483_647)
    targetOutput: int = Field(ge=0, le=2_147_483_647)
    vppLimitMin: float = Field(gt=0, le=99_999_999.99, multiple_of=0.01)
    timeUnitConfirmed: bool
    qualityYieldPct: float = Field(ge=0, le=100)
    reworkUnits: Nonnegative
    defectUnits: Nonnegative
    initialPipelineWip: bool
    initialWipByEdge: dict[str, Count] | None = None
    singleSharedLogist: bool
    simulationSeed: int | None = None
    marksMode: Literal["auto", "manual"]
    controlMarkMinutes: list[Nonnegative] | None = None
    planProfile: Literal["linear", "custom"] | None = None
    customPlanByMinute: dict[str, Count] | None = None
    defectSequence: list[bool] | None = None
    reworkSequence: list[bool] | None = None


class Group(DocumentModel):
    id: Key
    code: str
    title: str = Field(max_length=200)
    kind: Literal["workstation", "assembly", "otk", "zone"]
    x: float
    y: float
    w: float = Field(gt=0)
    h: float = Field(gt=0)
    staff: int = Field(ge=1)
    executionMode: Mode | None = None
    elapsedCycleSec: Nonnegative | None = None
    cycleTimeSource: CycleSource | None = None
    assignedStaffIds: list[str] | None = None
    tableCostRub: Nonnegative
    equipmentCostRub: Nonnegative
    areaSqm: Nonnegative
    locked: bool
    collapsed: bool | None = None


class Node(DocumentModel):
    id: Key
    kind: Literal[
        "warehouse",
        "output",
        "workstation",
        "machine",
        "assembly",
        "otk",
        "operation",
        "step",
        "ref",
    ]
    title: str = Field(max_length=200)
    x: float
    y: float
    timeValue: Nonnegative | None
    timeUnit: TimeUnit
    staff: Count
    executionMode: Mode | None = None
    elapsedCycleSec: Nonnegative | None = None
    cycleTimeSource: CycleSource | None = None
    assignedStaffIds: list[str] | None = None
    overheadRub: Nonnegative
    locked: bool
    stationGroupId: Key | None = None
    stepNo: int | None = Field(default=None, ge=1)
    dependsOnStepIds: list[str] | None = None
    qualityCriterion: str | None = None
    tooling: str | None = None
    requiredSkill: str | None = None
    stockQty: Count | None = None
    capacityQty: Count | None = None
    unitPriceRub: Nonnegative | None = None
    targetRatePerShift: Count | None = None
    storageRule: str | None = None
    refSheetId: Key | None = None


class Edge(DocumentModel):
    id: Key
    from_: str = Field(alias="from")
    to: Key
    method: Literal[
        "Вручную", "Тележка", "Машина", "Грузовик", "Последовательность", "Переход между столами"
    ]
    timeValue: Nonnegative | None
    timeUnit: TimeUnit
    batchSize: int = Field(ge=1)
    bufferCapacity: Count | None = None
    costRub: Nonnegative


class Sticky(DocumentModel):
    id: Key
    x: float
    y: float
    title: str | None = Field(default=None, max_length=200)
    text: str = Field(max_length=10000)


class Mark(DocumentModel):
    minute: Nonnegative
    plan: Nonnegative
    fact: Nonnegative
    reason: str = Field(max_length=2000)


class ComputedMark(Mark):
    deviation: float


class Nzp(DocumentModel):
    id: Key
    name: str = Field(max_length=200)
    priceRub: Nonnegative
    qtyStart: Nonnegative
    qtyEnd: Nonnegative
    isFastener: bool


class Violation(DocumentModel):
    id: Key
    title: str
    count: Count


class Safety(DocumentModel):
    accidentsCount: Count
    nearMissCount: Count
    violations: list[Violation]


class Personnel(DocumentModel):
    workScore: float = Field(ge=0, le=10)
    teamScore: float = Field(ge=0, le=10)
    leaderScore: float = Field(ge=0, le=10)
    idleLimitPct: float = Field(ge=0, le=100)


class Finance(DocumentModel):
    operatorWageRub: Nonnegative
    logistWageRub: Nonnegative
    logistCount: Count
    otkWageRub: Nonnegative
    otkCount: Count
    prodLeadWageRub: Nonnegative
    laborManagerWageRub: Nonnegative
    imprManagerWageRub: Nonnegative
    imprManagerCount: Count
    areaRatePerSqmRub: Nonnegative
    totalAreaSqm: Nonnegative
    tableCostRub: Nonnegative
    screwdriverCostRub: Nonnegative
    screwdriversCount: Count
    materialCostPerUnitRub: Nonnegative
    fixedOverheadOhrRub: Nonnegative
    safetyFinePerViolationRub: Nonnegative
    revenuePerUnitRub: Nonnegative
    clientClaimsRub: Nonnegative
    costPeriod: Literal["shift", "month", "year"]
    shiftCountPerPeriod: int = Field(ge=1)
    workingDaysPerPeriod: int = Field(ge=1)
    depreciationPeriodShifts: float = Field(ge=1)
    depreciationMode: Literal[
        "per_period_allocated", "full_capex_shift_provisional", "excluded_from_unit_cost"
    ]
    costAccountingMode: Literal["normalized_period", "rck_stand_provisional"]
    deriveCountsFromGraph: bool
    fixedOverheadAllocationFactor: float = Field(ge=0, le=1)


class _PhysicalSheet(DocumentModel):
    id: Key
    name: str = Field(min_length=1, max_length=200)
    viewLevel: Literal["stations", "steps"]
    shiftConfig: ShiftConfig
    groups: list[Group] = Field(max_length=1000)
    nodes: list[Node] = Field(max_length=5000)
    edges: list[Edge] = Field(max_length=10000)
    stickies: list[Sticky] = Field(max_length=1000)
    manualMarks: list[Mark]
    nzpItems: list[Nzp]
    safety: Safety
    personnel: Personnel
    finance: Finance
    testDivZeroMode: bool

    @model_validator(mode="after")
    def graph_integrity(self) -> Self:
        ids = [n.id for n in self.nodes] + [g.id for g in self.groups]
        if len(set(ids)) != len(ids) or len({e.id for e in self.edges}) != len(self.edges):
            raise ValueError("Идентификаторы элементов графа должны быть уникальны.")
        lookup = {n.id: n for n in self.nodes}
        groups = {g.id for g in self.groups}
        for n in self.nodes:
            if n.kind == "step" and n.stationGroupId not in groups:
                raise ValueError("Шаг должен ссылаться на существующую группу.")
        adjacency: dict[str, list[str]] = {i: [] for i in ids}
        for e in self.edges:
            if e.from_ not in adjacency or e.to not in adjacency:
                raise ValueError("Ребро ссылается на отсутствующий узел.")
            if any(lookup.get(k) and lookup[k].kind == "ref" for k in (e.from_, e.to)):
                raise ValueError("Навигационные ссылки не участвуют в графе процесса.")
            adjacency[e.from_].append(e.to)
        indegree = dict.fromkeys(ids, 0)
        for children in adjacency.values():
            for target in children:
                indegree[target] += 1
        pending = [k for k, count in indegree.items() if count == 0]
        visited = 0
        while pending:
            current = pending.pop()
            visited += 1
            for target in adjacency[current]:
                indegree[target] -= 1
                if indegree[target] == 0:
                    pending.append(target)
        if visited != len(ids):
            raise ValueError("Граф процесса содержит цикл.")
        return self


class ProcessSheetV2(_PhysicalSheet):
    schemaVersion: Literal[2]


class ProcessSheetV3(_PhysicalSheet):
    schemaVersion: Literal[3]
    hierarchy: ProcessHierarchy | None = None

    @field_validator("hierarchy", mode="before")
    @classmethod
    def hierarchy_not_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError(
                "Иерархия должна отсутствовать либо содержать непустой список контейнеров."
            )
        return value

    @model_validator(mode="after")
    def hierarchy_integrity(self) -> Self:
        if self.hierarchy is not None:
            source_ids = {
                item.id
                for items in (self.groups, self.nodes, self.edges, self.stickies)
                for item in items
            }
            eligible_ids = {group.id for group in self.groups} | {
                node.id
                for node in self.nodes
                if node.kind in {"workstation", "machine", "assembly", "otk", "operation"}
            }
            validate_hierarchy(self.hierarchy, source_ids, eligible_ids)
        return self


# Keep the existing v2 class API for known legacy fixtures/seed callers.
ProcessSheet = ProcessSheetV2
VersionedProcessSheet = Annotated[
    ProcessSheetV2 | ProcessSheetV3, Field(discriminator="schemaVersion")
]
_sheet_adapter = TypeAdapter(VersionedProcessSheet)


def validate_process_sheet(value: object) -> ProcessSheetV2 | ProcessSheetV3:
    return _sheet_adapter.validate_python(value)


class DocumentImport(DocumentModel):
    id: str
    teamId: str
    name: str = Field(min_length=1, max_length=200)
    templateCode: str = Field(max_length=64)
    schemaVersion: Literal[2, 3]
    activeSheetId: Key
    compareBaselineSheetId: Key | None = None
    sheets: list[VersionedProcessSheet] = Field(min_length=1, max_length=30)
    losses: list[LossDocument] = Field(default_factory=list)
    version: int = Field(ge=1)
    updatedAt: str

    @model_validator(mode="after")
    def sheets_valid(self) -> Self:
        validate_sheets(
            self.sheets, self.activeSheetId, self.compareBaselineSheetId, self.schemaVersion
        )
        if any(loss.sheetId not in {sheet.id for sheet in self.sheets} for loss in self.losses):
            raise ValueError("Карточка потерь ссылается на отсутствующий лист.")
        return self


def validate_sheets(
    sheets: list[VersionedProcessSheet], active: str, baseline: str | None, version: int
) -> None:
    if any(sheet.schemaVersion != version for sheet in sheets):
        raise ValueError("Версии документа и всех листов должны совпадать.")
    keys = {s.id for s in sheets}
    if len(keys) != len(sheets):
        raise ValueError("Идентификаторы листов должны быть уникальны.")
    if active not in keys or (baseline is not None and baseline not in keys):
        raise ValueError("Выбранный лист отсутствует в документе.")
    if any(
        node.kind == "ref" and node.refSheetId is not None and node.refSheetId not in keys
        for sheet in sheets
        for node in sheet.nodes
    ):
        raise ValueError("Сначала удалите или измените ссылки на удаляемый лист.")


class ProjectCreateRequest(WriteModel):
    name: str = Field(min_length=1, max_length=200)
    source: Literal["template", "empty", "import"]
    template_code: Literal["factory_processes", "furniture_plant"] | None = None
    initial_document: DocumentImport | None = None

    @model_validator(mode="after")
    def source_present(self) -> Self:
        if self.source == "template" and self.template_code is None:
            raise ValueError("Для шаблона требуется template_code.")
        if self.source == "import" and self.initial_document is None:
            raise ValueError("Для импорта требуется initial_document.")
        return self


class ProjectUpdateRequest(DocumentModel):
    expected_version: int = Field(ge=1)
    name: str = Field(min_length=1, max_length=200)
    schema_version: Literal[2, 3] = 2
    active_sheet_id: Key
    compare_baseline_sheet_id: Key | None = None
    sheets: list[VersionedProcessSheet] = Field(min_length=1, max_length=30)

    @model_validator(mode="after")
    def sheets_valid(self) -> Self:
        validate_sheets(
            self.sheets, self.active_sheet_id, self.compare_baseline_sheet_id, self.schema_version
        )
        return self


class ProjectListItemResponse(BaseModel):
    id: UUID
    team_id: UUID
    name: str
    template_code: str
    schema_version: int
    active_sheet_id: str
    sheets_count: int
    version: int
    created_at: datetime
    updated_at: datetime


class ProjectDetailResponse(ProjectListItemResponse):
    compare_baseline_sheet_id: str | None
    sheets: list[VersionedProcessSheet]
    losses: list[LossDocument]
