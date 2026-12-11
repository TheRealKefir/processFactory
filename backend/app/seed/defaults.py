"""Independent empty process document; industry templates are deferred."""

import json
from pathlib import Path

from app.schemas.projects import ProcessSheet, ProcessSheetV3, ProjectDocumentPayload


def empty_sheet() -> ProcessSheet:
    """Historical v2 factory used by existing seed/snapshot fixtures."""
    return ProcessSheet.model_validate(
        {
            "id": "shift_1",
            "name": "Лист 1",
            "schemaVersion": 2,
            "viewLevel": "stations",
            "shiftConfig": {
                "shiftLabel": "Лист 1",
                "durationMin": 20,
                "taktSec": 120,
                "targetOutput": 10,
                "vppLimitMin": 10,
                "timeUnitConfirmed": False,
                "qualityYieldPct": 100,
                "reworkUnits": 0,
                "defectUnits": 0,
                "initialPipelineWip": False,
                "initialWipByEdge": {},
                "singleSharedLogist": True,
                "marksMode": "auto",
                "controlMarkMinutes": list(range(2, 21, 2)),
                "planProfile": "linear",
            },
            "groups": [],
            "nodes": [
                {
                    "id": "wh",
                    "kind": "warehouse",
                    "title": "Склад",
                    "x": 80,
                    "y": 180,
                    "timeValue": 0,
                    "timeUnit": "сек",
                    "staff": 0,
                    "overheadRub": 0,
                    "locked": False,
                },
                {
                    "id": "op",
                    "kind": "workstation",
                    "title": "Рабочее место 1",
                    "x": 320,
                    "y": 180,
                    "timeValue": 60,
                    "timeUnit": "сек",
                    "staff": 1,
                    "overheadRub": 0,
                    "locked": False,
                    "executionMode": "serial",
                },
                {
                    "id": "out",
                    "kind": "output",
                    "title": "Выпуск",
                    "x": 560,
                    "y": 180,
                    "timeValue": 0,
                    "timeUnit": "сек",
                    "staff": 0,
                    "overheadRub": 0,
                    "locked": False,
                },
            ],
            "edges": [
                {
                    "id": "edge_1",
                    "from": "wh",
                    "to": "op",
                    "method": "Вручную",
                    "timeValue": 2,
                    "timeUnit": "сек",
                    "batchSize": 1,
                    "bufferCapacity": None,
                    "costRub": 0,
                },
                {
                    "id": "edge_2",
                    "from": "op",
                    "to": "out",
                    "method": "Вручную",
                    "timeValue": 2,
                    "timeUnit": "сек",
                    "batchSize": 1,
                    "bufferCapacity": None,
                    "costRub": 0,
                },
            ],
            "stickies": [],
            "manualMarks": [],
            "nzpItems": [],
            "safety": {"accidentsCount": 0, "nearMissCount": 0, "violations": []},
            "personnel": {"workScore": 8, "teamScore": 8, "leaderScore": 8, "idleLimitPct": 10},
            "finance": {
                "operatorWageRub": 15000,
                "logistWageRub": 17000,
                "logistCount": 0,
                "otkWageRub": 8000,
                "otkCount": 0,
                "prodLeadWageRub": 40000,
                "laborManagerWageRub": 25000,
                "imprManagerWageRub": 20000,
                "imprManagerCount": 2,
                "areaRatePerSqmRub": 1800,
                "totalAreaSqm": 0,
                "tableCostRub": 6000,
                "screwdriverCostRub": 12000,
                "screwdriversCount": 0,
                "materialCostPerUnitRub": 15000,
                "fixedOverheadOhrRub": 95000,
                "safetyFinePerViolationRub": 2000,
                "revenuePerUnitRub": 70000,
                "clientClaimsRub": 0,
                "costPeriod": "shift",
                "shiftCountPerPeriod": 1,
                "workingDaysPerPeriod": 1,
                "depreciationPeriodShifts": 1,
                "depreciationMode": "per_period_allocated",
                "costAccountingMode": "normalized_period",
                "deriveCountsFromGraph": True,
                "fixedOverheadAllocationFactor": 1,
            },
            "testDivZeroMode": False,
        }
    )


def current_empty_sheet() -> ProcessSheetV3:
    """New editable sheets use v3 without inventing a hierarchy or rewriting old data."""
    source = empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)
    return ProcessSheetV3.model_validate({**source, "schemaVersion": 3})


_DEFAULT_PROJECT_PATH = Path(__file__).with_name("default_project.json")


def default_project_document() -> ProjectDocumentPayload:
    """Load the preconfigured default project document."""
    raw = json.loads(_DEFAULT_PROJECT_PATH.read_text(encoding="utf-8"))
    return ProjectDocumentPayload.model_validate(raw)
