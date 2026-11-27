from uuid import uuid4

from httpx import AsyncClient

from tests.conftest import bearer, bootstrap


async def test_invite_is_one_use_role_cannot_be_self_assigned(client: AsyncClient) -> None:
    leader = await bootstrap(client)
    user = leader["user"]
    invite = await client.post(
        f"/api/teams/{user['team_id']}/invites", headers=bearer(leader), json={"role": "checker"}
    )
    assert invite.status_code == 201
    payload = {
        "invite_code": invite.json()["invite_code"],
        "login": "team1_checker",
        "password": "test-password-123",
    }
    rejected = await client.post("/api/auth/join", json={**payload, "role": "leader"})
    assert rejected.status_code == 422
    joined = await client.post("/api/auth/join", json=payload)
    assert joined.status_code == 201
    assert joined.json()["user"]["role"] == "checker"
    assert (
        await client.post("/api/auth/join", json={**payload, "login": "another"})
    ).status_code == 400
    assert (
        "code_hash"
        not in (
            await client.get(f"/api/teams/{user['team_id']}/invites", headers=bearer(leader))
        ).text
    )
    project = await client.post(
        "/api/projects", headers=bearer(leader), json={"name": "Процесс", "source": "empty"}
    )
    checker = bearer(joined.json())
    assert (
        await client.put(
            f"/api/projects/{project.json()['id']}",
            headers=checker,
            json={
                "expected_version": 1,
                **{
                    k: v
                    for k, v in project.json().items()
                    if k in {"name", "schema_version", "active_sheet_id", "sheets"}
                },
            },
        )
    ).status_code == 403
    assert (await client.get("/api/templates", headers=checker)).json() == {"items": []}


async def test_cross_team_every_resource_is_404_even_for_checker(client: AsyncClient) -> None:
    team_a = await bootstrap(client)
    project = (
        await client.post(
            "/api/projects", headers=bearer(team_a), json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    team_b = await bootstrap(client, "team2")
    base = f"/api/projects/{project['id']}"
    for path in [
        base,
        base + "/runs",
        base + "/losses",
        base + "/acceptance-checks",
        f"/api/teams/{team_a['user']['team_id']}/invites",
    ]:
        response = await client.get(path, headers=bearer(team_b))
        assert response.status_code == 404, response.text
        assert response.json()["code"] == "RESOURCE_NOT_FOUND"
    response = await client.post(
        base + "/acceptance-check",
        headers=bearer(team_b),
        json={"run_id": str(uuid4()), "sheet_key": "shift_1"},
    )
    assert response.status_code == 404


async def test_refresh_rotation_reuse_revokes_entire_family(client: AsyncClient) -> None:
    await bootstrap(client)
    old = client.cookies.get("pf_refresh_token")
    assert old
    assert (await client.post("/api/auth/refresh")).status_code == 401
    headers = {"X-Requested-With": "XMLHttpRequest"}
    rotated = await client.post("/api/auth/refresh", headers=headers)
    assert rotated.status_code == 200
    new = client.cookies.get("pf_refresh_token")
    assert old != new
    client.cookies.clear()
    client.cookies.set("pf_refresh_token", old)
    reused = await client.post("/api/auth/refresh", headers=headers)
    assert reused.status_code == 401
    assert reused.json()["code"] == "AUTH_REFRESH_REUSED"
    client.cookies.clear()
    client.cookies.set("pf_refresh_token", new)
    assert (await client.post("/api/auth/refresh", headers=headers)).status_code == 401


async def test_deleted_or_disabled_users_cannot_use_existing_jwt(
    client: AsyncClient, db_factory
) -> None:
    from sqlalchemy import update

    from app.models.tables import User

    session = await bootstrap(client)
    async with db_factory() as db:
        await db.execute(update(User).where(User.login == "team1_leader").values(is_active=False))
        await db.commit()
    response = await client.get("/api/projects", headers=bearer(session))
    assert response.status_code == 401


async def test_cross_team_mutations_hide_resources_before_role_checks(client: AsyncClient) -> None:
    from uuid import uuid4

    from tests.test_projects_and_validation import update_payload

    team_a = await bootstrap(client)
    project = (
        await client.post(
            "/api/projects", headers=bearer(team_a), json={"name": "Процесс", "source": "empty"}
        )
    ).json()
    team_b = await bootstrap(client, "team2")
    invite = (
        await client.post(
            f"/api/teams/{team_b['user']['team_id']}/invites",
            headers=bearer(team_b),
            json={"role": "checker"},
        )
    ).json()
    checker = (
        await client.post(
            "/api/auth/join",
            json={
                "invite_code": invite["invite_code"],
                "login": "foreign_checker",
                "password": "test-password-123",
            },
        )
    ).json()
    base = f"/api/projects/{project['id']}"
    for actor in [team_b, checker]:
        headers = bearer(actor)
        response = await client.put(base, headers=headers, json=update_payload(project))
        assert response.status_code == 404
        assert (await client.delete(base, headers=headers)).status_code == 404
        assert (
            await client.post(
                f"/api/teams/{team_a['user']['team_id']}/invites",
                headers=headers,
                json={"role": "leader"},
            )
        ).status_code == 404
        assert (
            await client.delete(
                f"/api/teams/{team_a['user']['team_id']}/invites/{uuid4()}", headers=headers
            )
        ).status_code == 404
        assert (await client.get(base + f"/runs/{uuid4()}", headers=headers)).status_code == 404
        assert (
            await client.delete(base + f"/losses/{uuid4()}", headers=headers)
        ).status_code == 404
