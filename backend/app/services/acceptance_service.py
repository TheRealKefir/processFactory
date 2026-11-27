from decimal import localcontext
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.security import CurrentUser
from app.models.tables import AcceptanceCheck, ShiftRun
from app.repositories.resources import get_child, get_sheet, get_team_project, page
from app.schemas.acceptance import AcceptanceCheckRequest, AcceptanceCheckResponse


def acceptance_response(row: AcceptanceCheck) -> AcceptanceCheckResponse:
    return AcceptanceCheckResponse(
        **{
            k: getattr(row, "criteria_jsonb" if k == "criteria" else k)
            for k in AcceptanceCheckResponse.model_fields
        }
    )


async def create(
    db: AsyncSession, user: CurrentUser, project_id: UUID, data: AcceptanceCheckRequest
) -> AcceptanceCheckResponse:
    project = await get_team_project(db, project_id, user, "acceptance:check", lock=True)
    run = await get_child(db, ShiftRun, project_id, data.run_id)
    if run.sheet_key != data.sheet_key:
        raise AppError(400, "BAD_REQUEST", "Лист не совпадает с листом сохранённого прогона.")
    sheet = await get_sheet(db, project_id, data.sheet_key)
    output_ok = run.valid_output is not None and run.valid_output >= sheet.target_output
    vpp_ok = run.vpp_min is not None and run.vpp_min <= sheet.vpp_limit_min
    # Decimal output facts may use all 38 persisted digits; default precision is only 28.
    with localcontext() as context:
        context.prec = 50
        output_deviation = (
            None if run.valid_output is None else str(run.valid_output - sheet.target_output)
        )
        vpp_deviation = None if run.vpp_min is None else str(run.vpp_min - sheet.vpp_limit_min)
    criteria = {
        "output_ok": output_ok,
        "actual_output": None if run.valid_output is None else str(run.valid_output),
        "target_output": sheet.target_output,
        "output_deviation": output_deviation,
        "vpp_ok": vpp_ok,
        "actual_vpp_min": None if run.vpp_min is None else str(run.vpp_min),
        "vpp_limit_min": str(sheet.vpp_limit_min),
        "vpp_deviation_min": vpp_deviation,
        "time_unit_confirmed_ok": sheet.time_unit_confirmed,
        "no_div_zero_ok": not run.division_by_zero,
    }
    row = AcceptanceCheck(
        project_id=project_id,
        run_id=run.id,
        sheet_key=data.sheet_key,
        document_version=project.version,
        checked_by_user_id=user.user_id,
        criteria_jsonb=criteria,
        passed=all([output_ok, vpp_ok, sheet.time_unit_confirmed, not run.division_by_zero]),
    )
    db.add(row)
    await db.flush()
    response = acceptance_response(row)
    await db.commit()
    return response


async def list_checks(
    db: AsyncSession, user: CurrentUser, project_id: UUID, sheet_key: str | None, **kwargs: Any
) -> tuple[list[AcceptanceCheckResponse], int]:
    await get_team_project(db, project_id, user)
    filters = [AcceptanceCheck.project_id == project_id]
    if sheet_key is not None:
        filters.append(AcceptanceCheck.sheet_key == sheet_key)
    rows, total = await page(db, AcceptanceCheck, filters, **kwargs)
    return [acceptance_response(row) for row in rows], total
