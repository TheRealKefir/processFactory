from httpx import AsyncClient

from tests.conftest import bearer, bootstrap


def update_payload(project: dict) -> dict:
    return {
        "expected_version": project["version"],
        **{
            k: project[k]
            for k in [
                "name",
                "schema_version",
                "active_sheet_id",
                "compare_baseline_sheet_id",
                "sheets",
            ]
        },
    }


async def test_project_and_loss_occ_are_independent(client: AsyncClient) -> None:
    session = await bootstrap(client)
    headers = bearer(session)
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    base = f"/api/projects/{project['id']}"
    loss_data = {
        "sheet_key": project["active_sheet_id"],
        "node_or_edge_id": "op",
        "node_title": "Операция",
        "muda_type": "Ожидание",
        "observation": "Простой",
        "analysis": {
            "whys": ["Причина"],
            "rootWhyIndex": 0,
            "ishikawa6M": {
                k: "" for k in ["Люди", "Оборудование", "Материалы", "Методы", "Среда", "Измерения"]
            },
            "d3Containment": "",
            "d5Action": "",
            "targetMetric": "vpp",
            "d8Standardization": "",
        },
        "status": "draft",
    }
    loss = await client.post(base + "/losses", headers=headers, json=loss_data)
    assert loss.status_code == 201, loss.text
    replay = await client.post(
        base + "/losses", headers=headers, json={**loss_data, "id": loss.json()["id"]}
    )
    assert replay.status_code in {201, 409}
    update = update_payload(project)
    saved = await client.put(base, headers=headers, json=update)
    assert saved.status_code == 200, saved.text
    assert saved.json()["version"] == 2
    assert len(saved.json()["losses"]) == 1
    stale = await client.put(base, headers=headers, json=update)
    assert stale.status_code == 409
    assert stale.json()["meta"]["server_version"] == 2
    loss_update = {k: v for k, v in loss_data.items() if k != "sheet_key"}
    url = base + "/losses/" + loss.json()["id"]
    assert (
        await client.put(url, headers=headers, json={"expected_version": 1, **loss_update})
    ).status_code == 200
    assert (
        await client.put(url, headers=headers, json={"expected_version": 1, **loss_update})
    ).status_code == 409
    assert (await client.get(base, headers=headers)).json()["version"] == 2
    assert (
        await client.put(base, headers=headers, json={**update, "losses": []})
    ).status_code == 422


async def test_strict_document_validation_and_camelcase_roundtrip(client: AsyncClient) -> None:
    headers = bearer(await bootstrap(client))
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    url = f"/api/projects/{project['id']}"
    update = update_payload(project)
    update["sheets"][0]["nodes"][1]["timeUnit"] = "час"
    invalid = await client.put(url, headers=headers, json=update)
    assert invalid.status_code == 422
    assert invalid.json()["field_errors"]
    update["sheets"][0]["nodes"][1]["timeUnit"] = "сек"
    update["sheets"][0]["nodes"][1]["overheadRub"] = -1
    assert (await client.put(url, headers=headers, json=update)).status_code == 422
    update["sheets"][0]["nodes"][1]["overheadRub"] = 0
    update["sheets"][0]["finance"]["email"] = "forbidden@example.test"
    assert (await client.put(url, headers=headers, json=update)).status_code == 422


async def test_import_invalid_loss_is_422_and_never_creates_partial_project(
    client: AsyncClient,
) -> None:
    headers = bearer(await bootstrap(client))
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    document = {
        "id": project["id"],
        "teamId": project["team_id"],
        "name": "Импорт",
        "templateCode": "empty",
        "schemaVersion": project["schema_version"],
        "activeSheetId": project["active_sheet_id"],
        "compareBaselineSheetId": None,
        "sheets": project["sheets"],
        "losses": [{"arbitrary": True}],
        "version": 1,
        "updatedAt": project["updated_at"],
    }
    response = await client.post(
        "/api/projects",
        headers=headers,
        json={"name": "Импорт", "source": "import", "initial_document": document},
    )
    assert response.status_code == 422
    assert (await client.get("/api/projects", headers=headers)).json()["total"] == 1


async def test_nonempty_loss_document_roundtrip_and_project_put_preserves_it(
    client: AsyncClient,
) -> None:
    from uuid import uuid4

    headers = bearer(await bootstrap(client))
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    analysis = {
        "whys": ["Нет стандарта"],
        "rootWhyIndex": 0,
        "rootIshikawaBranch": None,
        "ishikawa6M": {
            k: "" for k in ["Люди", "Оборудование", "Материалы", "Методы", "Среда", "Измерения"]
        },
        "d3Containment": "Проверка",
        "d5Action": "Стандарт",
        "targetMetric": "vpp",
        "d8Standardization": "Закрепить",
        "linkedOptimizationAction": "custom",
    }
    loss = {
        "id": str(uuid4()),
        "sheetId": project["active_sheet_id"],
        "nodeOrEdgeId": "op",
        "nodeTitle": "Операция",
        "mudaType": "Ожидание",
        "observation": "Ожидание задания",
        **analysis,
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
    assert body["losses"][0]["nodeOrEdgeId"] == "op"
    assert body["losses"][0]["whys"] == ["Нет стандарта"]
    url = f"/api/projects/{body['id']}"
    assert (await client.put(url, headers=headers, json=update_payload(body))).json()[
        "losses"
    ] == body["losses"]
    separate = (await client.get(url + "/losses", headers=headers)).json()["items"][0]
    assert separate["node_or_edge_id"] == "op"
    assert separate["analysis"] == analysis
    assert "nodeOrEdgeId" not in separate
