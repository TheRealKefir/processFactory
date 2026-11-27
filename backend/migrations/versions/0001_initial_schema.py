"""Initial frozen schema (ten tables); independent from future ORM metadata."""

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

DDL = """-- 1. Команды (152-ФЗ: без ФИО, email, телефонов и паспортных данных)
CREATE TABLE teams (
    id UUID PRIMARY KEY,
    code VARCHAR(64) UNIQUE NOT NULL,
    title VARCHAR(200) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Пользователи (только обезличенный login + Argon2id hash + role + team_id)
CREATE TABLE users (
    id UUID PRIMARY KEY,
    team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    login VARCHAR(64) UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(32) NOT NULL CHECK (role IN ('leader', 'analyst', 'developer', 'checker')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX users_team_id_idx ON users (team_id);

-- 3. Одноразовые/лимитированные приглашения в команду (хранится только SHA-256 хеш кода)
CREATE TABLE invites (
    id UUID PRIMARY KEY,
    team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    code_hash VARCHAR(64) UNIQUE NOT NULL,
    role VARCHAR(32) NOT NULL CHECK (role IN ('leader', 'analyst', 'developer', 'checker')),
    max_uses INT NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
    used_count INT NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL,
    created_by_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX invites_team_id_idx ON invites (team_id);
CREATE INDEX invites_created_by_idx ON invites (created_by_user_id);

-- 4. Refresh-токены (ротация и отзыв семейства при компрометации)
CREATE TABLE refresh_tokens (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    family_id UUID NOT NULL,
    token_hash VARCHAR(64) UNIQUE NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL,
    replaced_by_id UUID NULL REFERENCES refresh_tokens(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_id_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_id_idx ON refresh_tokens (family_id);

-- 5. Проекты (строгая изоляция по team_id и optimistic concurrency version)
CREATE TABLE projects (
    id UUID PRIMARY KEY,
    team_id UUID NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    name VARCHAR(200) NOT NULL,
    template_code VARCHAR(64) NOT NULL,
    schema_version INT NOT NULL DEFAULT 2 CHECK (schema_version >= 1),
    active_sheet_id VARCHAR(64) NOT NULL,
    compare_baseline_sheet_id VARCHAR(64) NULL,
    version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX projects_team_id_updated_idx ON projects (team_id, updated_at DESC);

-- 6. Листы / состояния смен
CREATE TABLE project_sheets (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    sheet_key VARCHAR(64) NOT NULL,
    name VARCHAR(200) NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    schema_version INT NOT NULL DEFAULT 2 CHECK (schema_version >= 1),
    view_level VARCHAR(16) NOT NULL DEFAULT 'stations' CHECK (view_level IN ('stations', 'steps')),
    shift_label VARCHAR(120) NOT NULL,
    duration_min INT NOT NULL DEFAULT 20 CHECK (duration_min > 0),
    takt_sec INT NOT NULL DEFAULT 120 CHECK (takt_sec > 0),
    target_output INT NOT NULL DEFAULT 10 CHECK (target_output >= 0),
    vpp_limit_min NUMERIC(10, 2) NOT NULL DEFAULT 10.00 CHECK (vpp_limit_min > 0),
    time_unit_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
    shift_config_jsonb JSONB NOT NULL,      -- доп. поля ShiftConfig + testDivZeroMode (camelCase)
    graph_jsonb JSONB NOT NULL,             -- groups, nodes, edges, stickies (camelCase)
    manual_marks_jsonb JSONB NOT NULL DEFAULT '[]'::jsonb,
    nzp_jsonb JSONB NOT NULL,               -- NzpItem[] (camelCase)
    finance_jsonb JSONB NOT NULL,           -- FinancialConfig (camelCase)
    safety_personnel_jsonb JSONB NOT NULL,  -- { safety, personnel } (camelCase)
    UNIQUE (project_id, sheet_key)
);
CREATE INDEX project_sheets_project_id_idx ON project_sheets (project_id, sort_order);

-- 7. Неизменяемые снимки расчётных прогонов смены
CREATE TABLE shift_runs (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    sheet_key VARCHAR(64) NOT NULL,
    project_version INT NOT NULL CHECK (project_version >= 1),
    engine_version VARCHAR(32) NOT NULL,
    schema_version INT NOT NULL CHECK (schema_version >= 1),
    input_hash VARCHAR(64) NOT NULL,
    input_snapshot_jsonb JSONB NOT NULL,    -- канонический снимок расчётного входа листа
    valid_output INT NULL CHECK (valid_output IS NULL OR valid_output >= 0),
    raw_output INT NULL CHECK (raw_output IS NULL OR raw_output >= 0),
    vpp_min NUMERIC(10, 2) NULL CHECK (vpp_min IS NULL OR vpp_min >= 0),
    bottleneck_node VARCHAR(200) NULL,
    bottleneck_load_pct NUMERIC(8, 2) NULL CHECK
    (bottleneck_load_pct IS NULL OR bottleneck_load_pct >= 0),
    nzp_qty INT NOT NULL CHECK (nzp_qty >= 0),
    nzp_rub NUMERIC(14, 2) NOT NULL CHECK (nzp_rub >= 0),
    total_cost_rub NUMERIC(14, 2) NOT NULL CHECK (total_cost_rub >= 0),
    revenue_rub NUMERIC(14, 2) NOT NULL CHECK (revenue_rub >= 0),
    profit_rub NUMERIC(14, 2) NOT NULL,
    unit_cost_rub NUMERIC(14, 2) NULL CHECK (unit_cost_rub IS NULL OR unit_cost_rub >= 0),
    division_by_zero BOOLEAN NOT NULL DEFAULT FALSE,
    marks_jsonb JSONB NOT NULL,
    summary_jsonb JSONB NOT NULL,
    created_by_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (valid_output = 0 AND division_by_zero = TRUE AND unit_cost_rub IS NULL)
        OR (valid_output IS NULL AND unit_cost_rub IS NULL)
        OR (valid_output > 0 AND division_by_zero = FALSE)
    )
);
CREATE INDEX shift_runs_project_sheet_created_idx ON shift_runs
    (project_id, sheet_key, created_at DESC);
CREATE INDEX shift_runs_created_by_idx ON shift_runs (created_by_user_id);

-- 8. Журнал потерь, 5 почему, Исикава, 8D
CREATE TABLE loss_cases (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    sheet_key VARCHAR(64) NOT NULL,
    node_or_edge_id VARCHAR(64) NOT NULL,
    node_title VARCHAR(200) NOT NULL,
    muda_type VARCHAR(64) NOT NULL,
    observation TEXT NOT NULL,
    analysis_jsonb JSONB NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied')),
    version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX loss_cases_project_sheet_created_idx ON loss_cases
    (project_id, sheet_key, created_at DESC);

-- 9. Аудит проверок приёмки (БСА-5.2)
CREATE TABLE acceptance_checks (
    id UUID PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    run_id UUID NOT NULL REFERENCES shift_runs(id) ON DELETE RESTRICT,
    sheet_key VARCHAR(64) NOT NULL,
    document_version INT NOT NULL CHECK (document_version >= 1),
    passed BOOLEAN NOT NULL,
    criteria_jsonb JSONB NOT NULL,          -- результаты и отклонения по 4 обязательным критериям
    checked_by_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX acceptance_checks_project_created_idx ON acceptance_checks
    (project_id, created_at DESC);
CREATE INDEX acceptance_checks_run_id_idx ON acceptance_checks (run_id);

-- 10. Учёт версий идемпотентного seed
CREATE TABLE seed_history (
    seed_key VARCHAR(64) PRIMARY KEY,
    seed_version INT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX refresh_tokens_replaced_by_idx ON refresh_tokens (replaced_by_id);
CREATE INDEX acceptance_checks_checked_by_idx ON acceptance_checks (checked_by_user_id);
"""


def upgrade() -> None:
    for statement in DDL.split(";"):
        if statement.strip():
            op.execute(statement)


def downgrade() -> None:
    for name in [
        "seed_history",
        "acceptance_checks",
        "loss_cases",
        "shift_runs",
        "project_sheets",
        "projects",
        "refresh_tokens",
        "invites",
        "users",
        "teams",
    ]:
        op.drop_table(name)
