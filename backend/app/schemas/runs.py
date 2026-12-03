from datetime import datetime
from decimal import Decimal, InvalidOperation
from typing import Annotated, Any, Self, get_args
from uuid import UUID

from pydantic import Field, model_validator

from app.schemas.common import DocumentModel, Key, guard_json
from app.schemas.projects import ComputedMark, validate_process_sheet

Money = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
RunDecimal = Annotated[Decimal, Field(ge=0, max_digits=38, decimal_places=18)]


def _contains_decimal(annotation: object) -> bool:
    return annotation is Decimal or any(_contains_decimal(item) for item in get_args(annotation))


class ShiftRunCreateRequest(DocumentModel):
    sheet_key: Key
    project_version: int = Field(ge=1)
    engine_version: str = Field(min_length=1, max_length=32)
    schema_version: int = Field(ge=1, le=2_147_483_647)
    input_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    input_snapshot: dict[str, Any]
    valid_output: RunDecimal | None
    raw_output: int | None = Field(ge=0, le=2_147_483_647)
    vpp_min: RunDecimal | None
    bottleneck_node: str | None = Field(max_length=200)
    bottleneck_load_pct: RunDecimal | None
    nzp_qty: RunDecimal
    nzp_rub: Money
    total_cost_rub: Money
    revenue_rub: Money
    profit_rub: Decimal = Field(max_digits=14, decimal_places=2)
    unit_cost_rub: Money | None
    division_by_zero: bool
    marks: list[ComputedMark]
    summary: dict[str, Any]

    @model_validator(mode="before")
    @classmethod
    def privacy_and_size(cls, value: Any) -> Any:
        if not isinstance(value, dict):
            guard_json(value)
            return value
        # Responses inherit this validator; historical metadata must stay readable unchanged.
        if cls is ShiftRunCreateRequest:
            version = value.get("schema_version")
            if not isinstance(version, (int, float)) or version not in (2, 3):
                raise ValueError("Для нового прогона поддерживается schema_version=2 или 3.")
            snapshot = value.get("input_snapshot")
            if isinstance(snapshot, dict) and version != snapshot.get("schemaVersion"):
                raise ValueError(
                    "schema_version должен совпадать с input_snapshot.schemaVersion."
                )
        # A declared decimal such as "81234567890" is a quantity, not contact text.
        # Scan all remaining content normally; field validation still checks the original value.
        scanned = dict(value)
        for name, field in cls.model_fields.items():
            raw = value.get(name)
            if isinstance(raw, str) and _contains_decimal(field.annotation):
                try:
                    scanned[name] = Decimal(raw)
                except InvalidOperation:
                    pass
        guard_json(scanned)
        return value

    @model_validator(mode="after")
    def run_invariants(self) -> Self:
        if self.valid_output == 0 and (not self.division_by_zero or self.unit_cost_rub is not None):
            raise ValueError(
                "При нулевом выпуске division_by_zero=true и unit_cost_rub=null обязательны."
            )
        if self.valid_output is None and self.unit_cost_rub is not None:
            raise ValueError("При неизвестном выпуске себестоимость должна быть null.")
        if self.valid_output is not None and self.valid_output > 0 and self.division_by_zero:
            raise ValueError("При положительном выпуске division_by_zero должен быть false.")
        validate_process_sheet(self.input_snapshot)
        return self


class ShiftRunResponse(ShiftRunCreateRequest):
    id: UUID
    project_id: UUID
    created_by_user_id: UUID | None
    created_at: datetime


class ShiftRunSummaryResponse(DocumentModel):
    id: UUID
    project_id: UUID
    sheet_key: str
    project_version: int
    engine_version: str
    schema_version: int
    input_hash: str
    valid_output: Decimal | None
    raw_output: int | None
    vpp_min: Decimal | None
    unit_cost_rub: Decimal | None
    division_by_zero: bool
    created_at: datetime
