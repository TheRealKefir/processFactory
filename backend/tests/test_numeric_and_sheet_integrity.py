"""Fractional fact persistence and parent-serialized sheet/card lifecycle."""

import asyncio
from copy import deepcopy
from decimal import Decimal
from uuid import UUID

import pytest
from alembic import command
from alembic.config import Config
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import text

from app.main import ALEMBIC_PATH
from app.models.tables import ShiftRun
from app.schemas.losses import LossAnalysis
from app.schemas.projects import ComputedMark, ProcessSheet
from app.schemas.runs import ShiftRunCreateRequest
from app.seed.defaults import empty_sheet
from tests.conftest import bearer, bootstrap
from tests.test_projects_and_validation import update_payload


def fractional_sheet() -> dict:
    sheet = empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)
    sheet["nzpItems"] = [
        {
            "id": "part",
            "name": "Материал",
            "priceRub": 10,
            "qtyStart": 0.25,
            "qtyEnd": 1.5,
            "isFastener": False,
        }
    ]
    sheet["manualMarks"] = [{"minute": 20, "plan": 2.5, "fact": 1.5, "reason": "Замер"}]
    sheet["finance"]["depreciationPeriodShifts"] = 1.5
    sheet["shiftConfig"].update(marksMode="manual", defectUnits=0.25, reworkUnits=0.5)
    return sheet


def loss_payload(sheet_key: str) -> dict:
    return {
        "sheet_key": sheet_key,
        "node_or_edge_id": "op",
        "node_title": "Операция",
        "muda_type": "Ожидание",
        "observation": "Простой",
        "analysis": {
            "whys": ["Причина"],
            "rootWhyIndex": 0,
            "ishikawa6M": {
                key: ""
                for key in ["Люди", "Оборудование", "Материалы", "Методы", "Среда", "Измерения"]
            },
            "d3Containment": "",
            "d5Action": "",
            "targetMetric": "vpp",
            "d8Standardization": "",
        },
        "status": "draft",
    }


def run_payload(project: dict) -> dict:
    return {
        "sheet_key": project["active_sheet_id"],
        "project_version": project["version"],
        "engine_version": "2.0.0-provisional",
        "schema_version": project["sheets"][0]["schemaVersion"],
        "input_hash": "c" * 64,
        "input_snapshot": project["sheets"][0],
        "valid_output": "1.5",
        "raw_output": 2,
        "vpp_min": "1.00",
        "bottleneck_node": None,
        "bottleneck_load_pct": None,
        "nzp_qty": "0.25",
        "nzp_rub": "2.50",
        "total_cost_rub": "3.00",
        "revenue_rub": "6.00",
        "profit_rub": "3.00",
        "unit_cost_rub": "2.00",
        "division_by_zero": False,
        "marks": [{"minute": 20, "plan": 2, "fact": 1.5, "reason": "", "deviation": -0.5}],
        "summary": {},
    }


def test_fractional_document_facts_do_not_become_discrete_counts() -> None:
    sheet = ProcessSheet.model_validate(fractional_sheet())
    assert sheet.nzpItems[0].qtyStart == 0.25
    assert sheet.nzpItems[0].qtyEnd == 1.5
    assert sheet.manualMarks[0].plan == 2.5
    assert sheet.manualMarks[0].fact == 1.5
    assert sheet.shiftConfig.defectUnits == 0.25
    assert sheet.shiftConfig.reworkUnits == 0.5
    assert sheet.finance.depreciationPeriodShifts == 1.5
    assert ComputedMark(minute=20, plan=2, fact=1.5, reason="", deviation=-0.5).deviation == -0.5
    for mutation in ["batch", "safety", "staff", "logist", "depreciation"]:
        invalid = fractional_sheet()
        if mutation == "batch":
            invalid["edges"][0]["batchSize"] = 1.5
        elif mutation == "safety":
            invalid["safety"]["accidentsCount"] = 0.5
        elif mutation == "staff":
            invalid["nodes"][1]["staff"] = 1.5
        elif mutation == "logist":
            invalid["finance"]["logistCount"] = 0.5
        else:
            invalid["finance"]["depreciationPeriodShifts"] = 0.5
        with pytest.raises(ValidationError):
            ProcessSheet.model_validate(invalid)


@pytest.mark.parametrize(
    "whys, root, valid",
    [
        ([], -1, True),
        (["Причина"], -1, True),
        (["Причина"], 0, True),
        ([], 0, False),
        (["Причина"], 1, False),
        ([], -2, False),
    ],
)
def test_loss_root_sentinel_never_selects_a_nonexistent_cause(whys, root, valid) -> None:
    data = {**loss_payload("shift_1")["analysis"], "whys": whys, "rootWhyIndex": root}
    if valid:
        assert LossAnalysis.model_validate(data).rootWhyIndex == root
    else:
        with pytest.raises(ValidationError):
            LossAnalysis.model_validate(data)


@pytest.mark.parametrize("field", ["valid_output", "nzp_qty", "vpp_min", "bottleneck_load_pct"])
@pytest.mark.parametrize(
    "value", ["0.1234567890123456789", "100000000000000000000", "-0.1", "NaN", "Infinity"]
)
def test_run_quantities_reject_precision_loss_before_postgresql(field: str, value: str) -> None:
    project = {
        "active_sheet_id": "shift_1",
        "version": 1,
        "sheets": [empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)],
    }
    data = run_payload(project)
    data[field] = value
    with pytest.raises(ValidationError) as failure:
        ShiftRunCreateRequest.model_validate(data)
    assert any(error["loc"] == (field,) for error in failure.value.errors())


def test_run_quantity_upper_precision_and_unknown_zero_invariants() -> None:
    project = {
        "active_sheet_id": "shift_1",
        "version": 1,
        "sheets": [empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)],
    }
    data = run_payload(project)
    exact = "99999999999999999999.123456789012345678"
    accepted = ShiftRunCreateRequest.model_validate({**data, "valid_output": exact})
    assert accepted.valid_output == Decimal(exact)
    unknown = ShiftRunCreateRequest.model_validate(
        {**data, "valid_output": None, "unit_cost_rub": None}
    )
    assert unknown.valid_output is None
    assert unknown.division_by_zero is False
    zero = ShiftRunCreateRequest.model_validate(
        {**data, "valid_output": "0", "unit_cost_rub": None, "division_by_zero": True}
    )
    assert zero.valid_output == 0
    with pytest.raises(ValidationError):
        ShiftRunCreateRequest.model_validate({**data, "valid_output": "0"})
    with pytest.raises(ValidationError):
        ShiftRunCreateRequest.model_validate({**data, "raw_output": 1.5})


def test_derived_vpp_and_demand_load_are_not_limited_to_money_precision() -> None:
    project = {
        "active_sheet_id": "shift_1",
        "version": 1,
        "sheets": [empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)],
    }
    data = {**run_payload(project), "vpp_min": 10 / 60, "bottleneck_load_pct": 1000 / 7}
    run = ShiftRunCreateRequest.model_validate(data)
    assert run.vpp_min == Decimal("0.16666666666666666")
    assert run.bottleneck_load_pct == Decimal("142.85714285714286")
    with pytest.raises(ValidationError):
        ShiftRunCreateRequest.model_validate({**data, "total_cost_rub": "0.001"})


def test_declared_decimal_strings_are_facts_while_contact_text_remains_forbidden() -> None:
    project = {
        "active_sheet_id": "shift_1",
        "version": 1,
        "sheets": [empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)],
    }
    data = {**run_payload(project), "valid_output": "81234567890"}
    assert ShiftRunCreateRequest.model_validate(data).valid_output == Decimal("81234567890")
    data["input_snapshot"]["stickies"] = [{"id": "note", "x": 0, "y": 0, "text": "81234567890"}]
    with pytest.raises(ValidationError, match="Персональные данные"):
        ShiftRunCreateRequest.model_validate(data)


async def test_fractional_project_import_update_and_draft_loss_roundtrip(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    sheet = fractional_sheet()
    document = {
        "id": "local-project",
        "teamId": "guest",
        "name": "Измерения",
        "templateCode": "empty",
        "schemaVersion": 2,
        "activeSheetId": sheet["id"],
        "sheets": [sheet],
        "losses": [],
        "version": 1,
        "updatedAt": "2026-11-28T00:00:00Z",
    }
    imported = await client.post(
        "/api/projects",
        headers=headers,
        json={
            "name": "Измерения",
            "source": "import",
            "initial_document": document,
        },
    )
    assert imported.status_code == 201, imported.text
    project = imported.json()
    base = f"/api/projects/{project['id']}"
    assert project["sheets"][0]["nzpItems"] == sheet["nzpItems"]
    project["sheets"][0]["nzpItems"][0]["qtyEnd"] = 0.25
    saved = await client.put(base, headers=headers, json=update_payload(project))
    assert saved.status_code == 200, saved.text
    assert saved.json()["sheets"][0]["nzpItems"][0]["qtyEnd"] == 0.25
    draft = loss_payload(sheet["id"])
    draft["analysis"].update(whys=[], rootWhyIndex=-1)
    loss = await client.post(base + "/losses", headers=headers, json=draft)
    assert loss.status_code == 201, loss.text
    restored = (await client.get(base, headers=headers)).json()
    assert restored["losses"][0]["rootWhyIndex"] == -1
    assert restored["losses"][0]["whys"] == []


async def test_fractional_runs_keep_exact_decimal_storage_and_acceptance(
    client: AsyncClient, db_factory
) -> None:
    headers = bearer(await bootstrap(client))
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    base = f"/api/projects/{project['id']}"
    data = {
        **run_payload(project),
        "vpp_min": "0.16666666666666666",
        "bottleneck_load_pct": "142.85714285714286",
    }
    response = await client.post(base + "/runs", headers=headers, json=data)
    assert response.status_code == 201, response.text
    run = response.json()
    assert Decimal(run["valid_output"]) == Decimal("1.5")
    assert Decimal(run["nzp_qty"]) == Decimal("0.25")
    assert Decimal(run["vpp_min"]) == Decimal("0.16666666666666666")
    assert Decimal(run["bottleneck_load_pct"]) == Decimal("142.85714285714286")
    assert run["raw_output"] == 2
    assert run["marks"][0]["deviation"] == -0.5
    async with db_factory() as db:
        persisted = await db.get(ShiftRun, UUID(run["id"]))
        assert persisted.valid_output == Decimal("1.5")
        assert persisted.nzp_qty == Decimal("0.25")
    details = (await client.get(base + "/runs/" + run["id"], headers=headers)).json()
    listing = (await client.get(base + "/runs", headers=headers)).json()["items"]
    assert details["valid_output"] == listing[0]["valid_output"]
    check = await client.post(
        base + "/acceptance-check",
        headers=headers,
        json={"run_id": run["id"], "sheet_key": data["sheet_key"]},
    )
    assert check.status_code == 201, check.text
    assert Decimal(check.json()["criteria"]["actual_output"]) == Decimal("1.5")
    assert Decimal(check.json()["criteria"]["output_deviation"]) == Decimal("-8.5")
    for field in ["valid_output", "nzp_qty", "vpp_min", "bottleneck_load_pct"]:
        invalid = await client.post(
            base + "/runs", headers=headers, json={**data, field: "0.1234567890123456789"}
        )
        assert invalid.status_code == 422
        assert any(error["field"] == f"body.{field}" for error in invalid.json()["field_errors"])
    assert (await client.get(base + "/runs", headers=headers)).json()["total"] == 1
    exact = "99999999999999999999.123456789012345678"
    largest = await client.post(
        base + "/runs", headers=headers, json={**data, "valid_output": exact, "nzp_qty": exact}
    )
    assert largest.status_code == 201, largest.text
    assert Decimal(largest.json()["valid_output"]) == Decimal(exact)
    assert Decimal(largest.json()["nzp_qty"]) == Decimal(exact)
    exact_check = await client.post(
        base + "/acceptance-check",
        headers=headers,
        json={"run_id": largest.json()["id"], "sheet_key": data["sheet_key"]},
    )
    assert exact_check.status_code == 201, exact_check.text
    assert Decimal(exact_check.json()["criteria"]["output_deviation"]) == Decimal(
        "99999999999999999989.123456789012345678"
    )


async def two_sheet_project(client: AsyncClient, headers: dict) -> dict:
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    second = deepcopy(project["sheets"][0])
    second.update(id="shift_2", name="Лист 2")
    project["sheets"].append(second)
    response = await client.put(
        f"/api/projects/{project['id']}", headers=headers, json=update_payload(project)
    )
    assert response.status_code == 200, response.text
    return response.json()


def remove_first_sheet(project: dict) -> dict:
    payload = update_payload(deepcopy(project))
    payload["sheets"] = payload["sheets"][1:]
    payload["active_sheet_id"] = "shift_2"
    payload["compare_baseline_sheet_id"] = None
    return payload


async def test_sheet_removal_with_8d_preserves_version_until_card_delete(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    project = await two_sheet_project(client, headers)
    base = f"/api/projects/{project['id']}"
    loss = await client.post(base + "/losses", headers=headers, json=loss_payload("shift_1"))
    assert loss.status_code == 201, loss.text
    removal = remove_first_sheet(project)
    blocked = await client.put(base, headers=headers, json=removal)
    assert blocked.status_code == 422, blocked.text
    assert blocked.json()["code"] == "VALIDATION_ERROR"
    assert blocked.json()["field_errors"]
    restored = (await client.get(base, headers=headers)).json()
    assert restored["version"] == 2
    assert len(restored["sheets"]) == 2
    assert len(restored["losses"]) == 1
    assert (
        await client.delete(base + "/losses/" + loss.json()["id"], headers=headers)
    ).status_code == 204
    accepted = await client.put(base, headers=headers, json=removal)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["version"] == 3
    assert len(accepted.json()["sheets"]) == 1


async def test_sheet_removal_rejects_remaining_navigation_reference(client: AsyncClient) -> None:
    headers = bearer(await bootstrap(client))
    project = await two_sheet_project(client, headers)
    removal = remove_first_sheet(project)
    reference = deepcopy(removal["sheets"][0]["nodes"][0])
    reference.update(id="ref", kind="ref", refSheetId="shift_1")
    removal["sheets"][0]["nodes"].append(reference)
    base = f"/api/projects/{project['id']}"
    blocked = await client.put(base, headers=headers, json=removal)
    assert blocked.status_code == 422
    assert (await client.get(base, headers=headers)).json()["version"] == 2


@pytest.mark.parametrize("create_first", [False, True])
async def test_competing_sheet_removal_and_card_create_never_leave_orphan(
    client: AsyncClient, create_first: bool
) -> None:
    headers = bearer(await bootstrap(client))
    project = await two_sheet_project(client, headers)
    base = f"/api/projects/{project['id']}"
    requests = [
        client.put(base, headers=headers, json=remove_first_sheet(project)),
        client.post(base + "/losses", headers=headers, json=loss_payload("shift_1")),
    ]
    if create_first:
        requests.reverse()
    responses = await asyncio.gather(*requests)
    if create_first:
        responses.reverse()
    assert tuple(response.status_code for response in responses) in {(200, 404), (422, 201)}
    restored = (await client.get(base, headers=headers)).json()
    keys = {sheet["id"] for sheet in restored["sheets"]}
    assert all(loss["sheetId"] in keys for loss in restored["losses"])


async def test_numeric_migration_preserves_integer_rows_and_guards_downgrade(
    client: AsyncClient, db_factory
) -> None:
    headers = bearer(await bootstrap(client))
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    data = {**run_payload(project), "valid_output": 2, "nzp_qty": 3, "marks": []}
    response = await client.post(f"/api/projects/{project['id']}/runs", headers=headers, json=data)
    assert response.status_code == 201, response.text
    async with db_factory() as db:
        engine = db.bind
    cfg = Config(str(ALEMBIC_PATH))

    async def migrate(revision: str, *, down: bool = False) -> None:
        async with engine.begin() as connection:

            def apply(sync_connection):
                cfg.attributes["connection"] = sync_connection
                (command.downgrade if down else command.upgrade)(cfg, revision)

            await connection.run_sync(apply)

    await migrate("0001", down=True)
    async with engine.connect() as connection:
        assert (
            await connection.execute(text("SELECT valid_output, nzp_qty FROM shift_runs"))
        ).one() == (2, 3)
    await migrate("head")
    async with engine.begin() as connection:
        column = (
            await connection.execute(
                text(
                    "SELECT numeric_precision, numeric_scale FROM information_schema.columns "
                    "WHERE table_schema=current_schema() AND table_name='shift_runs' "
                    "AND column_name='valid_output'"
                )
            )
        ).one()
        assert column == (38, 18)
        assert (
            await connection.execute(text("SELECT valid_output, nzp_qty FROM shift_runs"))
        ).one() == (2, 3)
    for output, wip in [("1.5", "3"), ("2", "0.25"), ("2147483648", "3"), ("2", "2147483648")]:
        async with engine.begin() as connection:
            await connection.execute(
                text("UPDATE shift_runs SET valid_output=:output, nzp_qty=:wip"),
                {"output": Decimal(output), "wip": Decimal(wip)},
            )
        with pytest.raises(RuntimeError, match="дробные|целочисленный"):
            await migrate("0001", down=True)
        async with engine.connect() as connection:
            assert (
                await connection.scalar(text("SELECT version_num FROM alembic_version")) == "0002"
            )
            assert (
                await connection.execute(text("SELECT valid_output, nzp_qty FROM shift_runs"))
            ).one() == (Decimal(output), Decimal(wip))
    async with engine.begin() as connection:
        await connection.execute(text("UPDATE shift_runs SET valid_output=2, nzp_qty=3"))
    for column, value in [
        ("vpp_min", "0.001"),
        ("vpp_min", "100000000"),
        ("bottleneck_load_pct", "0.001"),
        ("bottleneck_load_pct", "1000000"),
    ]:
        async with engine.begin() as connection:
            await connection.execute(
                text(f"UPDATE shift_runs SET {column}=:value"), {"value": Decimal(value)}
            )
        with pytest.raises(RuntimeError, match="точност|диапазон"):
            await migrate("0001", down=True)
        async with engine.begin() as connection:
            assert await connection.scalar(text(f"SELECT {column} FROM shift_runs")) == Decimal(
                value
            )
            await connection.execute(text(f"UPDATE shift_runs SET {column}=NULL"))
    await migrate("0001", down=True)
    await migrate("head")
