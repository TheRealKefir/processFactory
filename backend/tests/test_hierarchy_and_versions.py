"""Versioned hierarchy DTOs and lossless persistence in isolated PostgreSQL schemas."""

from copy import deepcopy
from datetime import datetime
from uuid import UUID

import pytest
from httpx import AsyncClient
from pydantic import ValidationError
from sqlalchemy import select

from app.models.tables import Project, ProjectSheet
from app.schemas.projects import ProjectUpdateRequest
from app.seed.defaults import empty_sheet
from tests.conftest import bearer, bootstrap
from tests.test_document_version_rejection import persisted_state
from tests.test_numeric_and_sheet_integrity import loss_payload, run_payload
from tests.test_projects_and_validation import update_payload


def container(key: str, members: list[str], parent: str | None = None) -> dict:
    return {"id": key, "title": key, "parentContainerId": parent, "memberEntityIds": members}


def hierarchy_sheet() -> dict:
    sheet = empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)
    sheet["schemaVersion"] = 3
    sheet["hierarchy"] = {"containers": [container("P", []), container("C", ["op"], "P")]}
    return sheet


def put_sheet(sheet: dict) -> dict:
    return {
        "expected_version": 1,
        "name": "Структура процесса",
        "schema_version": sheet["schemaVersion"],
        "active_sheet_id": sheet["id"],
        "sheets": [sheet],
    }


def import_document(sheet: dict) -> dict:
    return {
        "id": "source-project",
        "teamId": "source-team",
        "name": "Структура процесса",
        "templateCode": "empty",
        "schemaVersion": sheet["schemaVersion"],
        "activeSheetId": sheet["id"],
        "sheets": [sheet],
        "losses": [],
        "version": 1,
        "updatedAt": "2026-12-03T00:00:00Z",
    }


def test_v3_hierarchy_roundtrips_without_mutating_source_or_production_fields() -> None:
    sheet = hierarchy_sheet()
    sheet["hierarchy"]["containers"][1]["title"] = "  Процесс 🏭  "
    before = deepcopy(sheet)
    parsed = ProjectUpdateRequest.model_validate(put_sheet(sheet)).sheets[0]
    assert parsed.model_dump(mode="json", by_alias=True, exclude_unset=True) == before
    assert sheet == before


@pytest.mark.parametrize("version", [2, 3])
def test_flat_known_sheet_preserves_absent_hierarchy(version: int) -> None:
    sheet = hierarchy_sheet()
    sheet["schemaVersion"] = version
    del sheet["hierarchy"]
    result = ProjectUpdateRequest.model_validate(put_sheet(sheet)).sheets[0]
    assert "hierarchy" not in result.model_dump(exclude_unset=True)
    assert result.schemaVersion == version


@pytest.mark.parametrize("bad", [None, [], {}, {"containers": []}, {"containers": None}])
def test_v3_explicit_invalid_hierarchy_is_not_silently_removed(bad: object) -> None:
    sheet = hierarchy_sheet()
    sheet["hierarchy"] = bad
    with pytest.raises(ValidationError):
        ProjectUpdateRequest.model_validate(put_sheet(sheet))
    assert sheet["hierarchy"] == bad


@pytest.mark.parametrize(
    ("path", "value"),
    [
        (("id",), " "),
        (("id",), "x" * 65),
        (("id",), 7),
        (("title",), "\t\n"),
        (("title",), "🏭" * 201),
        (("parentContainerId",), "missing"),
        (("parentContainerId",), "C"),
        (("parentContainerId",), 7),
        (("memberEntityIds",), ["op", "op"]),
        (("memberEntityIds",), ["missing"]),
        (("memberEntityIds",), ["wh"]),
        (("memberEntityIds",), ["out"]),
        (("memberEntityIds",), [None]),
        (("memberEntityIds",), "op"),
        (("x",), 10),
    ],
)
def test_v3_rejects_bad_container_with_hierarchy_field_path(path: tuple, value: object) -> None:
    sheet = hierarchy_sheet()
    sheet["hierarchy"]["containers"][1][path[0]] = value
    before = deepcopy(sheet)
    with pytest.raises(ValidationError) as raised:
        ProjectUpdateRequest.model_validate(put_sheet(sheet))
    assert any("hierarchy" in error["loc"] for error in raised.value.errors())
    assert sheet == before


@pytest.mark.parametrize("collision", ["op", "wh", "out", "edge_1", "note"])
def test_container_identity_does_not_collide_with_any_physical_object(collision: str) -> None:
    sheet = hierarchy_sheet()
    sheet["stickies"] = [{"id": "note", "x": 0, "y": 0, "text": "Заметка"}]
    sheet["hierarchy"]["containers"][1]["id"] = collision
    with pytest.raises(ValidationError):
        ProjectUpdateRequest.model_validate(put_sheet(sheet))


@pytest.mark.parametrize("case", ["duplicate_id", "duplicate_owner", "cycle", "empty_child"])
def test_v3_rejects_invalid_whole_tree(case: str) -> None:
    sheet = hierarchy_sheet()
    items = sheet["hierarchy"]["containers"]
    if case == "duplicate_id":
        items.append(container("C", ["op"]))
    elif case == "duplicate_owner":
        items[0]["memberEntityIds"] = ["op"]
    elif case == "cycle":
        items[0]["parentContainerId"] = "C"
    else:
        items.append(container("empty", [], "C"))
    with pytest.raises(ValidationError):
        ProjectUpdateRequest.model_validate(put_sheet(sheet))


@pytest.mark.parametrize(("depth", "accepted"), [(32, True), (33, False)])
def test_depth_limit_is_transitive_and_independent_of_container_array_order(
    depth: int, accepted: bool
) -> None:
    sheet = hierarchy_sheet()
    sheet["hierarchy"]["containers"] = list(
        reversed(
            [
                container(f"p{i}", ["op"] if i == depth - 1 else [], f"p{i - 1}" if i else None)
                for i in range(depth)
            ]
        )
    )
    if accepted:
        ProjectUpdateRequest.model_validate(put_sheet(sheet))
    else:
        with pytest.raises(ValidationError):
            ProjectUpdateRequest.model_validate(put_sheet(sheet))


@pytest.mark.parametrize(("count", "accepted"), [(1000, True), (1001, False)])
def test_container_count_limit(count: int, accepted: bool) -> None:
    sheet = hierarchy_sheet()
    source = sheet["nodes"][1]
    sheet["nodes"] = [{**source, "id": f"op_{i}"} for i in range(count)]
    sheet["edges"] = []
    sheet["hierarchy"]["containers"] = [container(f"p{i}", [f"op_{i}"]) for i in range(count)]
    if accepted:
        ProjectUpdateRequest.model_validate(put_sheet(sheet))
    else:
        with pytest.raises(ValidationError):
            ProjectUpdateRequest.model_validate(put_sheet(sheet))


def test_unicode_limits_count_codepoints_and_preserve_meaningful_whitespace() -> None:
    sheet = hierarchy_sheet()
    sheet["hierarchy"] = {"containers": [container("🏭" * 64, ["op"])]}
    sheet["hierarchy"]["containers"][0]["title"] = "🏭" * 200
    parsed = ProjectUpdateRequest.model_validate(put_sheet(sheet)).sheets[0]
    assert parsed.model_dump(mode="json")["hierarchy"] == sheet["hierarchy"]


@pytest.mark.parametrize("field", ["id", "title", "memberEntityIds"])
@pytest.mark.parametrize(("value", "accepted"), [("\ufeff", False), ("\u0085", True)])
def test_presence_matches_frontend_trim_without_normalizing_identifiers(
    field: str, value: str, accepted: bool
) -> None:
    sheet = hierarchy_sheet()
    item = container("P", ["op"])
    sheet["hierarchy"] = {"containers": [item]}
    if field == "memberEntityIds":
        sheet["nodes"][1]["id"] = value
        sheet["edges"] = []
        item[field] = [value]
    else:
        item[field] = value
    if accepted:
        parsed = ProjectUpdateRequest.model_validate(put_sheet(sheet)).sheets[0]
        assert parsed.model_dump(mode="json")["hierarchy"] == sheet["hierarchy"]
    else:
        with pytest.raises(ValidationError):
            ProjectUpdateRequest.model_validate(put_sheet(sheet))


def test_two_megabyte_limit_applies_to_whole_put_not_each_sheet_independently() -> None:
    sheet = hierarchy_sheet()
    sheet["stickies"] = [
        {"id": f"note_{i}", "x": 0, "y": 0, "text": "я " * 4500} for i in range(80)
    ]
    payload = put_sheet(sheet)
    # Each sheet is individually below 2MB; their combined payload is not.
    ProjectUpdateRequest.model_validate(payload)
    later = deepcopy(sheet)
    later["id"] = "later"
    payload["sheets"].append(later)
    with pytest.raises(ValidationError, match="2 МБ"):
        ProjectUpdateRequest.model_validate(payload)


def test_v2_rejects_hierarchy_and_known_mixed_envelopes_are_rejected() -> None:
    v3 = hierarchy_sheet()
    payload = put_sheet(v3)
    payload["schema_version"] = 2
    with pytest.raises(ValidationError):
        ProjectUpdateRequest.model_validate(payload)
    v2 = deepcopy(v3)
    v2["schemaVersion"] = 2
    with pytest.raises(ValidationError):
        ProjectUpdateRequest.model_validate(put_sheet(v2))
    del v2["hierarchy"]
    payload = put_sheet(v2)
    payload["schema_version"] = 3
    with pytest.raises(ValidationError):
        ProjectUpdateRequest.model_validate(payload)


async def create_import(client: AsyncClient, headers: dict[str, str], sheet: dict) -> dict:
    response = await client.post(
        "/api/projects",
        headers=headers,
        json={
            "name": "Структура процесса",
            "source": "import",
            "initial_document": import_document(sheet),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


async def test_v3_import_put_get_preserve_tree_and_jsonb_discriminator(
    client: AsyncClient, db_factory
) -> None:
    headers = bearer(await bootstrap(client))
    sheet = hierarchy_sheet()
    project = await create_import(client, headers, sheet)
    assert project["schema_version"] == 3
    assert project["sheets"] == [sheet]
    base = f"/api/projects/{project['id']}"
    payload = update_payload(deepcopy(project))
    payload["sheets"][0]["hierarchy"]["containers"][0]["title"] = "Новый уровень"
    saved = await client.put(base, headers=headers, json=payload)
    assert saved.status_code == 200, saved.text
    assert saved.json()["version"] == project["version"] + 1
    assert saved.json()["sheets"] == payload["sheets"]
    assert (await client.get(base, headers=headers)).json() == saved.json()
    async with db_factory() as db:
        row = await db.scalar(select(Project).where(Project.id == UUID(project["id"])))
        stored = await db.scalar(select(ProjectSheet).where(ProjectSheet.project_id == row.id))
        assert row.schema_version == stored.schema_version == 3
        assert stored.graph_jsonb["hierarchy"] == payload["sheets"][0]["hierarchy"]
        assert set(stored.graph_jsonb) == {"groups", "nodes", "edges", "stickies", "hierarchy"}


async def test_v3_absent_hierarchy_roundtrips_as_absent_in_jsonb(
    client: AsyncClient, db_factory
) -> None:
    headers = bearer(await bootstrap(client))
    sheet = hierarchy_sheet()
    del sheet["hierarchy"]
    project = await create_import(client, headers, sheet)
    assert project["schema_version"] == 3
    assert "hierarchy" not in project["sheets"][0]
    async with db_factory() as db:
        row = await db.scalar(
            select(ProjectSheet).where(ProjectSheet.project_id == UUID(project["id"]))
        )
        assert "hierarchy" not in row.graph_jsonb


async def test_upgrade_preserves_old_runs_losses_and_rejects_downgrade_atomically(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    legacy_sheet = empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)
    original = await create_import(client, headers, legacy_sheet)
    assert original["schema_version"] == 2
    base = f"/api/projects/{original['id']}"
    old_run = await client.post(base + "/runs", headers=headers, json=run_payload(original))
    assert old_run.status_code == 201, old_run.text
    run_url = base + "/runs/" + old_run.json()["id"]
    stored_old_run = (await client.get(run_url, headers=headers)).json()
    loss = await client.post(
        base + "/losses", headers=headers, json=loss_payload(original["active_sheet_id"])
    )
    assert loss.status_code == 201, loss.text
    before_upgrade = await persisted_state(client, headers, base)
    upgraded = update_payload(original)
    upgraded.update(schema_version=3, sheets=[hierarchy_sheet()])
    saved = await client.put(base, headers=headers, json=upgraded)
    assert saved.status_code == 200, saved.text
    before = await persisted_state(client, headers, base)
    assert before["project"]["losses"] == before_upgrade["project"]["losses"]
    assert before["losses"] == before_upgrade["losses"]
    assert before["runs"] == before_upgrade["runs"]
    assert (await client.get(run_url, headers=headers)).json() == stored_old_run
    current_v2 = update_payload(deepcopy(saved.json()))
    current_v2.update(schema_version=2, sheets=original["sheets"])
    refused = await client.put(base, headers=headers, json=current_v2)
    assert refused.status_code == 422, refused.text
    assert refused.json()["code"] == "UNSUPPORTED_SCHEMA_VERSION"
    assert refused.json()["field_errors"][0]["field"] == "schema_version"
    assert await persisted_state(client, headers, base) == before
    stale = await client.put(base, headers=headers, json=update_payload(original))
    assert stale.status_code == 409, stale.text
    assert await persisted_state(client, headers, base) == before


async def test_v3_run_keeps_exact_input_while_existing_v2_runs_remain_readable(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    project = await create_import(client, headers, hierarchy_sheet())
    payload = run_payload(project)
    payload.update(schema_version=3, engine_version="2.2.0-provisional")
    result = await client.post(f"/api/projects/{project['id']}/runs", headers=headers, json=payload)
    assert result.status_code == 201, result.text
    run = result.json()
    assert run["input_snapshot"] == payload["input_snapshot"]
    assert run["schema_version"] == 3
    assert run["input_hash"] == payload["input_hash"]
    assert run["engine_version"] == "2.2.0-provisional"


async def test_invalid_tree_rejection_does_not_write_project_loss_or_run_state(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    project = await create_import(client, headers, hierarchy_sheet())
    base = f"/api/projects/{project['id']}"
    before = await persisted_state(client, headers, base)
    payload = update_payload(deepcopy(project))
    payload["sheets"][0]["hierarchy"]["containers"][1]["memberEntityIds"] = ["wh"]
    result = await client.put(base, headers=headers, json=payload)
    assert result.status_code == 422, result.text
    assert any("hierarchy" in err["field"] for err in result.json()["field_errors"])
    assert await persisted_state(client, headers, base) == before


async def test_hierarchy_preserves_checker_readonly_and_cross_team_isolation(
    client: AsyncClient,
) -> None:
    leader = await bootstrap(client)
    headers = bearer(leader)
    project = await create_import(client, headers, hierarchy_sheet())
    base = f"/api/projects/{project['id']}"
    before = await persisted_state(client, headers, base)
    invite = await client.post(
        f"/api/teams/{leader['user']['team_id']}/invites",
        headers=headers,
        json={"role": "checker"},
    )
    assert invite.status_code == 201
    joined = await client.post(
        "/api/auth/join",
        json={
            "invite_code": invite.json()["invite_code"],
            "login": "hierarchy_checker",
            "password": "test-password-123",
        },
    )
    assert joined.status_code == 201
    checker = bearer(joined.json())
    assert (await client.get(base, headers=checker)).json() == project
    payload = update_payload(deepcopy(project))
    payload["sheets"][0]["hierarchy"]["containers"][0]["title"] = "Запрещено"
    assert (await client.put(base, headers=checker, json=payload)).status_code == 403
    foreign = bearer(await bootstrap(client, "foreign_h"))
    assert (await client.get(base, headers=foreign)).status_code == 404
    assert (await client.put(base, headers=foreign, json=payload)).status_code == 404
    assert await persisted_state(client, headers, base) == before


@pytest.mark.parametrize(
    ("version", "stale", "expected_status", "expected_code"),
    [
        (2, True, 409, "VERSION_CONFLICT"),
        (3, True, 409, "VERSION_CONFLICT"),
        (2, False, 422, "UNSUPPORTED_SCHEMA_VERSION"),
        (3, False, 422, "VALIDATION_ERROR"),
    ],
)
async def test_occ_precedes_downgrade_and_loss_sheet_deletion_checks(
    client: AsyncClient,
    version: int,
    stale: bool,
    expected_status: int,
    expected_code: str,
) -> None:
    headers = bearer(await bootstrap(client))
    project = await create_import(client, headers, hierarchy_sheet())
    base = f"/api/projects/{project['id']}"
    adding = update_payload(deepcopy(project))
    later = deepcopy(project["sheets"][0])
    later.update(id="later", name="Второй лист")
    adding["sheets"].append(later)
    saved = await client.put(base, headers=headers, json=adding)
    assert saved.status_code == 200, saved.text
    current = saved.json()
    created_loss = await client.post(base + "/losses", headers=headers, json=loss_payload("later"))
    assert created_loss.status_code == 201, created_loss.text
    before = await persisted_state(client, headers, base)
    payload = update_payload(deepcopy(current))
    payload["sheets"] = payload["sheets"][:1]
    payload["schema_version"] = version
    payload["sheets"][0]["schemaVersion"] = version
    if version == 2:
        del payload["sheets"][0]["hierarchy"]
    if stale:
        payload["expected_version"] = project["version"]
    result = await client.put(base, headers=headers, json=payload)
    assert result.status_code == expected_status, result.text
    assert result.json()["code"] == expected_code
    if stale:
        assert result.json()["meta"] == {
            "server_version": current["version"],
            "server_updated_at": datetime.fromisoformat(current["updated_at"]).isoformat(),
        }
    elif version == 3:
        assert result.json()["field_errors"][0]["code"] == "SHEET_HAS_LOSSES"
    assert await persisted_state(client, headers, base) == before
