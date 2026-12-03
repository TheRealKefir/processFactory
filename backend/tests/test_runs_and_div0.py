from decimal import Decimal

from httpx import AsyncClient

from tests.conftest import bearer, bootstrap


async def test_runs_div0_and_acceptance_use_persisted_values(client: AsyncClient) -> None:
    session = await bootstrap(client)
    headers = bearer(session)
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    base = f"/api/projects/{project['id']}"
    data = {
        "sheet_key": project["active_sheet_id"],
        "project_version": 1,
        "engine_version": "2.0.0-provisional",
        "schema_version": project["schema_version"],
        "input_hash": "a" * 64,
        "input_snapshot": project["sheets"][0],
        "valid_output": 0,
        "raw_output": 0,
        "vpp_min": None,
        "bottleneck_node": None,
        "bottleneck_load_pct": None,
        "nzp_qty": 0,
        "nzp_rub": "0.00",
        "total_cost_rub": "100.00",
        "revenue_rub": "0.00",
        "profit_rub": "-100.00",
        "unit_cost_rub": None,
        "division_by_zero": False,
        "marks": [],
        "summary": {},
    }
    assert (await client.post(base + "/runs", headers=headers, json=data)).status_code == 422
    assert (
        await client.post(
            base + "/runs",
            headers=headers,
            json={**data, "division_by_zero": True, "unit_cost_rub": "0.00"},
        )
    ).status_code == 422
    run = await client.post(
        base + "/runs", headers=headers, json={**data, "division_by_zero": True}
    )
    assert run.status_code == 201, run.text
    assert run.json()["unit_cost_rub"] is None
    assert run.json()["vpp_min"] is None
    acceptance = await client.post(
        base + "/acceptance-check",
        headers=headers,
        json={"run_id": run.json()["id"], "sheet_key": data["sheet_key"]},
    )
    assert acceptance.status_code == 201, acceptance.text
    body = acceptance.json()
    assert body["passed"] is False
    assert Decimal(body["criteria"]["actual_output"]) == 0
    assert body["criteria"]["no_div_zero_ok"] is False
    assert body["criteria"]["vpp_ok"] is False
    assert (await client.get(base + "/acceptance-checks", headers=headers)).json()["total"] == 1
    assert (
        await client.put(base + "/runs/" + run.json()["id"], headers=headers, json=data)
    ).status_code == 405


async def test_checker_accepts_persisted_run_and_run_is_immutable(client: AsyncClient) -> None:
    from tests.test_projects_and_validation import update_payload

    leader = await bootstrap(client)
    headers = bearer(leader)
    project = (
        await client.post(
            "/api/projects", headers=headers, json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    base = f"/api/projects/{project['id']}"
    saved = update_payload(project)
    saved["sheets"][0]["shiftConfig"]["timeUnitConfirmed"] = True
    assert (await client.put(base, headers=headers, json=saved)).status_code == 200
    data = {
        "sheet_key": project["active_sheet_id"],
        "project_version": 2,
        "engine_version": "2.0.0-provisional",
        "schema_version": project["schema_version"],
        "input_hash": "b" * 64,
        "input_snapshot": saved["sheets"][0],
        "valid_output": 10,
        "raw_output": 10,
        "vpp_min": "8.80",
        "bottleneck_node": None,
        "bottleneck_load_pct": None,
        "nzp_qty": 0,
        "nzp_rub": "0.00",
        "total_cost_rub": "100.00",
        "revenue_rub": "700000.00",
        "profit_rub": "699900.00",
        "unit_cost_rub": "10.00",
        "division_by_zero": False,
        "marks": [],
        "summary": {},
    }
    run = (await client.post(base + "/runs", headers=headers, json=data)).json()
    invite = (
        await client.post(
            f"/api/teams/{leader['user']['team_id']}/invites",
            headers=headers,
            json={"role": "checker"},
        )
    ).json()
    checker = (
        await client.post(
            "/api/auth/join",
            json={
                "invite_code": invite["invite_code"],
                "login": "checker_test",
                "password": "test-password-123",
            },
        )
    ).json()
    checked = await client.post(
        base + "/acceptance-check",
        headers=bearer(checker),
        json={"run_id": run["id"], "sheet_key": data["sheet_key"]},
    )
    assert checked.status_code == 201
    assert checked.json()["passed"] is True
    assert Decimal(checked.json()["criteria"]["vpp_deviation_min"]) == Decimal("-1.20")
    assert checked.json()["document_version"] == 2
    assert (
        await client.post(
            base + "/acceptance-check",
            headers=bearer(checker),
            json={"run_id": run["id"], "sheet_key": data["sheet_key"], "valid_output": 500},
        )
    ).status_code == 422
    saved["expected_version"] = 2
    saved["sheets"][0]["shiftConfig"]["targetOutput"] = 11
    assert (await client.put(base, headers=headers, json=saved)).status_code == 200
    persisted = (await client.get(base + "/runs/" + run["id"], headers=headers)).json()
    assert Decimal(persisted["valid_output"]) == 10
    assert persisted["input_snapshot"]["shiftConfig"]["targetOutput"] == 10
    assert (await client.delete(base, headers=headers)).status_code == 204
