"""Preserve fractional facts and derived metrics without changing money or raw output."""

from alembic import op
from sqlalchemy import text

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE shift_runs "
        "ALTER COLUMN valid_output TYPE NUMERIC(38,18) USING valid_output::numeric(38,18), "
        "ALTER COLUMN nzp_qty TYPE NUMERIC(38,18) USING nzp_qty::numeric(38,18), "
        "ALTER COLUMN vpp_min TYPE NUMERIC(38,18) USING vpp_min::numeric(38,18), "
        "ALTER COLUMN bottleneck_load_pct TYPE NUMERIC(38,18) "
        "USING bottleneck_load_pct::numeric(38,18)"
    )


def downgrade() -> None:
    # Keep writers out between the guard and the casts; never round submitted facts.
    op.execute("LOCK TABLE shift_runs IN ACCESS EXCLUSIVE MODE")
    incompatible = op.get_bind().scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM shift_runs WHERE "
            "(valid_output IS NOT NULL AND (valid_output <> trunc(valid_output) "
            "OR valid_output NOT BETWEEN -2147483648 AND 2147483647)) "
            "OR nzp_qty <> trunc(nzp_qty) OR nzp_qty NOT BETWEEN -2147483648 AND 2147483647 "
            "OR (vpp_min IS NOT NULL AND (vpp_min <> trunc(vpp_min,2) "
            "OR vpp_min NOT BETWEEN 0 AND 99999999.99)) "
            "OR (bottleneck_load_pct IS NOT NULL "
            "AND (bottleneck_load_pct <> trunc(bottleneck_load_pct,2) "
            "OR bottleneck_load_pct NOT BETWEEN 0 AND 999999.99)))"
        )
    )
    if incompatible:
        raise RuntimeError(
            "Нельзя отменить миграцию 0002: дробные количества, значения вне диапазона "
            "или точности прежних столбцов. Экспортируйте данные и явно согласуйте их "
            "перенос без потери точности перед повтором."
        )
    op.execute(
        "ALTER TABLE shift_runs "
        "ALTER COLUMN valid_output TYPE INTEGER USING valid_output::integer, "
        "ALTER COLUMN nzp_qty TYPE INTEGER USING nzp_qty::integer, "
        "ALTER COLUMN vpp_min TYPE NUMERIC(10,2) USING vpp_min::numeric(10,2), "
        "ALTER COLUMN bottleneck_load_pct TYPE NUMERIC(8,2) "
        "USING bottleneck_load_pct::numeric(8,2)"
    )
