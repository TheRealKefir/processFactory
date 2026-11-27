"""PostgreSQL persistence models matching frozen API/DB contract."""

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base

ROLE_CHECK = "role IN ('leader', 'analyst', 'developer', 'checker')"


class Identity:
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)


class Created:
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Updated:
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Team(Identity, Created, Base):
    __tablename__ = "teams"
    code: Mapped[str] = mapped_column(String(64), unique=True)
    title: Mapped[str] = mapped_column(String(200))


class User(Identity, Created, Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint(ROLE_CHECK, name="role"),)
    team_id: Mapped[UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    login: Mapped[str] = mapped_column(String(64), unique=True)
    password_hash: Mapped[str] = mapped_column(Text)
    role: Mapped[str] = mapped_column(String(32))
    is_active: Mapped[bool] = mapped_column(Boolean, server_default="true")


class Invite(Identity, Created, Base):
    __tablename__ = "invites"
    __table_args__ = (
        CheckConstraint(ROLE_CHECK, name="role"),
        CheckConstraint("max_uses >= 1", name="max_uses"),
        CheckConstraint("used_count >= 0 AND used_count <= max_uses", name="used_count"),
    )
    team_id: Mapped[UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    role: Mapped[str] = mapped_column(String(32))
    max_uses: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    used_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )


class RefreshToken(Identity, Created, Base):
    __tablename__ = "refresh_tokens"
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    family_id: Mapped[UUID] = mapped_column(index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    replaced_by_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("refresh_tokens.id", ondelete="SET NULL"), index=True
    )


class Project(Identity, Created, Updated, Base):
    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("schema_version >= 1", name="schema_version"),
        CheckConstraint("version >= 1", name="version"),
        Index("projects_team_id_updated_idx", "team_id", "updated_at"),
    )
    team_id: Mapped[UUID] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(200))
    template_code: Mapped[str] = mapped_column(String(64))
    schema_version: Mapped[int] = mapped_column(Integer, default=2, server_default="2")
    active_sheet_id: Mapped[str] = mapped_column(String(64))
    compare_baseline_sheet_id: Mapped[str | None] = mapped_column(String(64))
    version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")


class ProjectSheet(Identity, Base):
    __tablename__ = "project_sheets"
    __table_args__ = (
        UniqueConstraint("project_id", "sheet_key"),
        CheckConstraint("schema_version >= 1", name="schema_version"),
        CheckConstraint("view_level IN ('stations', 'steps')", name="view_level"),
        CheckConstraint("duration_min > 0", name="duration_min"),
        CheckConstraint("takt_sec > 0", name="takt_sec"),
        CheckConstraint("target_output >= 0", name="target_output"),
        CheckConstraint("vpp_limit_min > 0", name="vpp_limit_min"),
        Index("project_sheets_project_id_idx", "project_id", "sort_order"),
    )
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    sheet_key: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(200))
    sort_order: Mapped[int] = mapped_column(Integer, default=0)
    schema_version: Mapped[int] = mapped_column(Integer, default=2)
    view_level: Mapped[str] = mapped_column(String(16), default="stations")
    shift_label: Mapped[str] = mapped_column(String(120))
    duration_min: Mapped[int] = mapped_column(Integer)
    takt_sec: Mapped[int] = mapped_column(Integer)
    target_output: Mapped[int] = mapped_column(Integer)
    vpp_limit_min: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    time_unit_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    shift_config_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)
    graph_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)
    manual_marks_jsonb: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list)
    nzp_jsonb: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    finance_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)
    safety_personnel_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)


class ShiftRun(Identity, Created, Base):
    __tablename__ = "shift_runs"
    __table_args__ = (
        CheckConstraint("project_version >= 1 AND schema_version >= 1", name="versions"),
        CheckConstraint("valid_output IS NULL OR valid_output >= 0", name="valid_output"),
        CheckConstraint("raw_output IS NULL OR raw_output >= 0", name="raw_output"),
        CheckConstraint("vpp_min IS NULL OR vpp_min >= 0", name="vpp_min"),
        CheckConstraint("bottleneck_load_pct IS NULL OR bottleneck_load_pct >= 0", name="load"),
        CheckConstraint(
            "nzp_qty >= 0 AND nzp_rub >= 0 AND total_cost_rub >= 0 AND revenue_rub >= 0",
            name="amounts",
        ),
        CheckConstraint("unit_cost_rub IS NULL OR unit_cost_rub >= 0", name="unit_cost"),
        CheckConstraint(
            "(valid_output = 0 AND division_by_zero = TRUE AND unit_cost_rub IS NULL) "
            "OR (valid_output IS NULL AND unit_cost_rub IS NULL) "
            "OR (valid_output > 0 AND division_by_zero = FALSE)",
            name="div_zero",
        ),
        Index("shift_runs_project_sheet_created_idx", "project_id", "sheet_key", "created_at"),
    )
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    sheet_key: Mapped[str] = mapped_column(String(64))
    project_version: Mapped[int] = mapped_column(Integer)
    engine_version: Mapped[str] = mapped_column(String(32))
    schema_version: Mapped[int] = mapped_column(Integer)
    input_hash: Mapped[str] = mapped_column(String(64))
    input_snapshot_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)
    valid_output: Mapped[Decimal | None] = mapped_column(Numeric(38, 18))
    raw_output: Mapped[int | None] = mapped_column(Integer)
    vpp_min: Mapped[Decimal | None] = mapped_column(Numeric(38, 18))
    bottleneck_node: Mapped[str | None] = mapped_column(String(200))
    bottleneck_load_pct: Mapped[Decimal | None] = mapped_column(Numeric(38, 18))
    nzp_qty: Mapped[Decimal] = mapped_column(Numeric(38, 18))
    nzp_rub: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    total_cost_rub: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    revenue_rub: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    profit_rub: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    unit_cost_rub: Mapped[Decimal | None] = mapped_column(Numeric(14, 2))
    division_by_zero: Mapped[bool] = mapped_column(Boolean, default=False)
    marks_jsonb: Mapped[list[dict[str, Any]]] = mapped_column(JSONB)
    summary_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)
    created_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )


class LossCase(Identity, Created, Updated, Base):
    __tablename__ = "loss_cases"
    __table_args__ = (
        CheckConstraint("status IN ('draft', 'applied')", name="status"),
        CheckConstraint("version >= 1", name="version"),
        Index("loss_cases_project_sheet_created_idx", "project_id", "sheet_key", "created_at"),
    )
    project_id: Mapped[UUID] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    sheet_key: Mapped[str] = mapped_column(String(64))
    node_or_edge_id: Mapped[str] = mapped_column(String(64))
    node_title: Mapped[str] = mapped_column(String(200))
    muda_type: Mapped[str] = mapped_column(String(64))
    observation: Mapped[str] = mapped_column(Text)
    analysis_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(String(32), default="draft")
    version: Mapped[int] = mapped_column(Integer, default=1)


class AcceptanceCheck(Identity, Created, Base):
    __tablename__ = "acceptance_checks"
    __table_args__ = (CheckConstraint("document_version >= 1", name="document_version"),)
    project_id: Mapped[UUID] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    run_id: Mapped[UUID] = mapped_column(
        ForeignKey("shift_runs.id", ondelete="RESTRICT"), index=True
    )
    sheet_key: Mapped[str] = mapped_column(String(64))
    document_version: Mapped[int] = mapped_column(Integer)
    passed: Mapped[bool] = mapped_column(Boolean)
    criteria_jsonb: Mapped[dict[str, Any]] = mapped_column(JSONB)
    checked_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), index=True
    )


class SeedHistory(Base):
    __tablename__ = "seed_history"
    seed_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    seed_version: Mapped[int] = mapped_column(Integer)
    applied_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
