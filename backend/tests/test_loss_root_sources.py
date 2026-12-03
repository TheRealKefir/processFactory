from uuid import uuid4

import pytest
from httpx import AsyncClient
from pydantic import ValidationError

from app.schemas.losses import LossAnalysis
from tests.conftest import bearer, bootstrap

BRANCHES = ["Люди", "Оборудование", "Материалы", "Методы", "Среда", "Измерения"]


def analysis(
    *, root_index: int = -1, branch: str | None = None, whys: list[str] | None = None
) -> dict:
    return {
        "whys": whys if whys is not None else [],
        "rootWhyIndex": root_index,
        "rootIshikawaBranch": branch,
        "ishikawa6M": {key: ("Причина" if key == branch else "") for key in BRANCHES},
        "d3Containment": "",
        "d5Action": "",
        "targetMetric": "vpp",
        "d8Standardization": "",
    }


@pytest.mark.parametrize("branch", BRANCHES)
def test_valid_ishikawa_branch_preserves_five_whys(branch: str) -> None:
    value = analysis(root_index=-1, branch=branch, whys=["a", "b", "c", "d", "e"])
    parsed = LossAnalysis.model_validate(value)
    assert parsed.rootIshikawaBranch == branch
    assert parsed.whys == ["a", "b", "c", "d", "e"]


def test_legacy_and_explicit_null_root_sources_are_valid() -> None:
    legacy = analysis(root_index=0, whys=["Причина"])
    legacy.pop("rootIshikawaBranch")
    assert "rootIshikawaBranch" not in legacy
    assert LossAnalysis.model_validate(legacy).rootIshikawaBranch is None
    assert LossAnalysis.model_validate(analysis()).rootIshikawaBranch is None


@pytest.mark.parametrize(
    "payload",
    [
        analysis(root_index=0, branch="Методы", whys=["Почему"]),
        {
            **analysis(root_index=-1, branch="Методы"),
            "ishikawa6M": {key: "" for key in BRANCHES},
        },
        analysis(root_index=-1, branch="Неизвестно"),
        {**analysis(root_index=-1, branch="Методы"), "ishikawa6M": {key: "" for key in BRANCHES}},
    ],
)
def test_invalid_root_source_combinations_are_rejected(payload: dict) -> None:
    with pytest.raises(ValidationError):
        LossAnalysis.model_validate(payload)


async def test_project_import_and_loss_api_preserve_ishikawa_branch(client: AsyncClient) -> None:
    session = await bootstrap(client, code="ishikawa")
    headers = bearer(session)
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    source = analysis(root_index=-1, branch="Методы", whys=["1", "2", "3", "4", "5"])
    loss = {
        "id": str(uuid4()),
        "sheetId": project["active_sheet_id"],
        "nodeOrEdgeId": "op",
        "nodeTitle": "Операция",
        "mudaType": "Ожидание",
        "observation": "Наблюдение",
        **source,
        "status": "draft",
        "version": 1,
        "updatedAt": project["updated_at"],
    }
    document = {
        "id": project["id"],
        "teamId": project["team_id"],
        "name": "Импорт",
        "templateCode": "empty",
        "schemaVersion": project["schema_version"],
        "activeSheetId": project["active_sheet_id"],
        "compareBaselineSheetId": None,
        "sheets": project["sheets"],
        "losses": [loss],
        "version": 1,
        "updatedAt": project["updated_at"],
    }
    imported = await client.post(
        "/api/projects",
        headers=headers,
        json={"name": "Импорт", "source": "import", "initial_document": document},
    )
    assert imported.status_code == 201, imported.text
    body = imported.json()
    assert body["losses"][0]["rootIshikawaBranch"] == "Методы"
    assert body["losses"][0]["whys"] == ["1", "2", "3", "4", "5"]
    loss_response = (
        await client.get(f"/api/projects/{body['id']}/losses", headers=headers)
    ).json()["items"][0]
    assert loss_response["analysis"]["rootIshikawaBranch"] == "Методы"
    assert loss_response["analysis"]["whys"] == ["1", "2", "3", "4", "5"]
    updated_project = await client.put(
        f"/api/projects/{body['id']}",
        headers=headers,
        json={
            "expected_version": body["version"],
            "name": body["name"],
            "schema_version": body["schema_version"],
            "active_sheet_id": body["active_sheet_id"],
            "compare_baseline_sheet_id": body["compare_baseline_sheet_id"],
            "sheets": body["sheets"],
        },
    )
    assert updated_project.status_code == 200, updated_project.text
    assert updated_project.json()["losses"][0]["rootIshikawaBranch"] == "Методы"
    assert updated_project.json()["losses"][0]["whys"] == ["1", "2", "3", "4", "5"]


async def test_old_client_cannot_erase_persisted_ishikawa_root(client: AsyncClient) -> None:
    session = await bootstrap(client, code="ishikawa_guard")
    headers = bearer(session)
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    base = f"/api/projects/{project['id']}"
    source = {
        "sheet_key": project["active_sheet_id"],
        "node_or_edge_id": "op",
        "node_title": "Операция",
        "muda_type": "Ожидание",
        "observation": "Наблюдение",
        "analysis": analysis(root_index=-1, branch="Методы", whys=["1", "2", "3", "4", "5"]),
        "status": "draft",
    }
    created = await client.post(base + "/losses", headers=headers, json=source)
    assert created.status_code == 201, created.text
    loss_id = created.json()["id"]
    invalid_payload = {key: value for key, value in source.items() if key != "sheet_key"}
    invalid_payload["expected_version"] = 1
    invalid_payload["analysis"] = {
        **source["analysis"],
        "rootWhyIndex": 0,
    }
    invalid = await client.put(base + f"/losses/{loss_id}", headers=headers, json=invalid_payload)
    assert invalid.status_code == 422
    old_payload = {key: value for key, value in source.items() if key != "sheet_key"}
    old_payload["expected_version"] = 1
    old_payload["observation"] = "Изменение старого клиента"
    old_payload["analysis"] = {
        key: value for key, value in source["analysis"].items() if key != "rootIshikawaBranch"
    }
    rejected = await client.put(base + f"/losses/{loss_id}", headers=headers, json=old_payload)
    assert rejected.status_code == 422
    assert any(
        item["field"] == "analysis.rootIshikawaBranch" for item in rejected.json()["field_errors"]
    )
    current = (await client.get(base + "/losses", headers=headers)).json()["items"][0]
    assert current["version"] == 1
    assert current["analysis"]["rootIshikawaBranch"] == "Методы"

    new_payload = {**old_payload, "expected_version": 1}
    new_payload["analysis"] = {**old_payload["analysis"], "rootIshikawaBranch": None}
    accepted = await client.put(base + f"/losses/{loss_id}", headers=headers, json=new_payload)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["analysis"].get("rootIshikawaBranch") is None
    switched = {
        **new_payload,
        "expected_version": 2,
        "analysis": analysis(root_index=-1, branch="Оборудование", whys=["1", "2", "3", "4", "5"]),
    }
    changed = await client.put(base + f"/losses/{loss_id}", headers=headers, json=switched)
    assert changed.status_code == 200, changed.text
    assert changed.json()["analysis"]["rootIshikawaBranch"] == "Оборудование"
    assert changed.json()["analysis"]["whys"] == ["1", "2", "3", "4", "5"]
