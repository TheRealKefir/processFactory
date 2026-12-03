"""Document version rejection preserves persisted state in isolated PostgreSQL schemas."""

from copy import deepcopy
from datetime import UTC, datetime
from uuid import uuid4

import pytest
from httpx import AsyncClient, Response

from app.schemas.runs import ShiftRunResponse
from app.seed.defaults import empty_sheet
from tests.conftest import bearer, bootstrap
from tests.test_numeric_and_sheet_integrity import loss_payload, run_payload
from tests.test_projects_and_validation import update_payload

INVALID_DOCUMENT_VERSIONS = [
    pytest.param("root", 4, id="future-root"),
    pytest.param("later_sheet", 4, id="future-later-sheet"),
    pytest.param("later_sheet", 1, id="mixed-legacy-later-sheet"),
    pytest.param("root", None, id="null-root"),
    pytest.param("root", "2", id="string-root"),
    pytest.param("root", 2.5, id="fractional-root"),
    pytest.param("later_sheet", None, id="null-later-sheet"),
    pytest.param("later_sheet", "2", id="string-later-sheet"),
    pytest.param("later_sheet", 2.5, id="fractional-later-sheet"),
]


async def persisted_state(client: AsyncClient, headers: dict[str, str], base: str) -> dict:
    state = {}
    for key, url in {
        "project": base,
        "projects": "/api/projects",
        "losses": base + "/losses",
        "runs": base + "/runs",
    }.items():
        response = await client.get(url, headers=headers)
        assert response.status_code == 200, response.text
        state[key] = response.json()
    return state


async def existing_project(client: AsyncClient) -> tuple[dict[str, str], str, dict]:
    headers = bearer(await bootstrap(client))
    # These rejection/history cases deliberately start from an actual v2 document.
    sheet = empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)
    document = {
        "id": "legacy-source", "teamId": "legacy-team", "name": "Проверка версий",
        "templateCode": "empty", "schemaVersion": 2, "activeSheetId": sheet["id"],
        "sheets": [sheet], "losses": [], "version": 1, "updatedAt": "2026-12-01T00:00:00Z",
    }
    response = await client.post(
        "/api/projects", headers=headers,
        json={"name": "Проверка версий", "source": "import", "initial_document": document},
    )
    assert response.status_code == 201, response.text
    project = response.json()
    base = f"/api/projects/{project['id']}"
    update = update_payload(deepcopy(project))
    later_sheet = deepcopy(project["sheets"][0])
    later_sheet.update(id="later_sheet", name="Второй лист")
    update["sheets"].append(later_sheet)
    saved = await client.put(base, headers=headers, json=update)
    assert saved.status_code == 200, saved.text
    project = saved.json()
    loss = await client.post(
        base + "/losses", headers=headers, json=loss_payload(project["active_sheet_id"])
    )
    assert loss.status_code == 201, loss.text
    run = await client.post(base + "/runs", headers=headers, json=run_payload(project))
    assert run.status_code == 201, run.text
    return headers, base, await persisted_state(client, headers, base)


async def assert_rejected_without_writes(
    response: Response,
    client: AsyncClient,
    headers: dict[str, str],
    base: str,
    before: dict,
) -> None:
    after = await persisted_state(client, headers, base)
    assert response.status_code == 422, response.text
    assert response.json()["code"] == "VALIDATION_ERROR"
    assert response.json()["field_errors"]
    assert after == before


@pytest.mark.parametrize(("location", "version"), INVALID_DOCUMENT_VERSIONS)
async def test_project_put_rejects_unknown_or_mixed_versions_without_writes(
    client: AsyncClient, location: str, version: object
) -> None:
    headers, base, before = await existing_project(client)
    payload = update_payload(deepcopy(before["project"]))
    if location == "root":
        payload["schema_version"] = version
    else:
        payload["sheets"][1]["schemaVersion"] = version
    response = await client.put(base, headers=headers, json=payload)
    await assert_rejected_without_writes(response, client, headers, base, before)


@pytest.mark.parametrize(("location", "version"), INVALID_DOCUMENT_VERSIONS)
async def test_import_rejects_unknown_or_mixed_versions_without_partial_create(
    client: AsyncClient, location: str, version: object
) -> None:
    headers, base, before = await existing_project(client)
    project = deepcopy(before["project"])
    document = {
        "id": project["id"],
        "teamId": project["team_id"],
        "name": "Отклоняемый импорт",
        "templateCode": project["template_code"],
        "schemaVersion": project["schema_version"],
        "activeSheetId": project["active_sheet_id"],
        "compareBaselineSheetId": project["compare_baseline_sheet_id"],
        "sheets": project["sheets"],
        "losses": project["losses"],
        "version": project["version"],
        "updatedAt": project["updated_at"],
    }
    if location == "root":
        document["schemaVersion"] = version
    else:
        document["sheets"][1]["schemaVersion"] = version
    response = await client.post(
        "/api/projects",
        headers=headers,
        json={"name": "Отклоняемый импорт", "source": "import", "initial_document": document},
    )
    await assert_rejected_without_writes(response, client, headers, base, before)


async def test_empty_project_create_does_not_accept_an_extra_version_envelope(
    client: AsyncClient,
) -> None:
    headers, base, before = await existing_project(client)
    response = await client.post(
        "/api/projects",
        headers=headers,
        json={"name": "Отклоняемый проект", "source": "empty", "schema_version": 3},
    )
    await assert_rejected_without_writes(response, client, headers, base, before)


@pytest.mark.parametrize("version", [1, 3, 99, None, "2", 2.5])
async def test_run_create_rejects_unsupported_outer_schema_without_writes(
    client: AsyncClient, version: object
) -> None:
    headers, base, before = await existing_project(client)
    payload = run_payload(deepcopy(before["project"]))
    payload["schema_version"] = version
    response = await client.post(base + "/runs", headers=headers, json=payload)
    await assert_rejected_without_writes(response, client, headers, base, before)


@pytest.mark.parametrize("version", [3, None, "2", 2.5])
async def test_run_create_rejects_invalid_input_snapshot_schema_without_writes(
    client: AsyncClient, version: object
) -> None:
    headers, base, before = await existing_project(client)
    payload = run_payload(deepcopy(before["project"]))
    payload["input_snapshot"]["schemaVersion"] = version
    response = await client.post(base + "/runs", headers=headers, json=payload)
    await assert_rejected_without_writes(response, client, headers, base, before)


@pytest.mark.parametrize("engine_version", ["2.0.0-provisional", "2.1.0-provisional"])
async def test_known_schema_run_does_not_restrict_existing_engine_versions(
    client: AsyncClient, engine_version: str
) -> None:
    headers, base, before = await existing_project(client)
    payload = run_payload(deepcopy(before["project"]))
    payload["engine_version"] = engine_version
    response = await client.post(base + "/runs", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    assert response.json()["engine_version"] == engine_version
    assert response.json()["schema_version"] == 2
    assert (await client.get(base, headers=headers)).json() == before["project"]


def test_historical_run_response_preserves_existing_outer_version_metadata() -> None:
    project = {
        "active_sheet_id": "shift_1",
        "version": 1,
        "sheets": [empty_sheet().model_dump(mode="json", by_alias=True)],
    }
    snapshot = run_payload(project)
    snapshot.update(
        id=uuid4(),
        project_id=uuid4(),
        created_by_user_id=None,
        created_at=datetime.now(UTC),
        schema_version=3,
    )
    response = ShiftRunResponse.model_validate(snapshot)
    assert response.schema_version == 3
    assert response.input_snapshot == snapshot["input_snapshot"]
    assert response.input_hash == snapshot["input_hash"]
