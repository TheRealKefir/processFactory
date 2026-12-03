"""Current empty creation is v3; explicit historical imports remain v2."""

from httpx import AsyncClient

from app.seed.defaults import empty_sheet
from tests.conftest import bearer, bootstrap


async def test_new_empty_project_uses_v3_without_synthesizing_hierarchy(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    response = await client.post(
        "/api/projects", headers=headers, json={"name": "Новый процесс", "source": "empty"}
    )
    assert response.status_code == 201, response.text
    project = response.json()
    assert project["schema_version"] == 3
    assert [sheet["schemaVersion"] for sheet in project["sheets"]] == [3]
    assert "hierarchy" not in project["sheets"][0]
    assert (await client.get(f"/api/projects/{project['id']}", headers=headers)).json() == project


async def test_explicit_v2_import_stays_historical_when_empty_default_is_v3(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    sheet = empty_sheet().model_dump(mode="json", by_alias=True, exclude_unset=True)
    document = {
        "id": "legacy-source", "teamId": "source-team", "name": "Исторический",
        "templateCode": "empty", "schemaVersion": 2, "activeSheetId": sheet["id"],
        "sheets": [sheet], "losses": [], "version": 7, "updatedAt": "2026-12-01T00:00:00Z",
    }
    response = await client.post("/api/projects", headers=headers, json={
        "name": "Исторический", "source": "import", "initial_document": document,
    })
    assert response.status_code == 201, response.text
    assert response.json()["schema_version"] == 2
    assert response.json()["sheets"][0]["schemaVersion"] == 2
    assert document["schemaVersion"] == 2
