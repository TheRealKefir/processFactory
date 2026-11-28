# Контракт базы данных PostgreSQL 17+ и REST API (`api-and-db.md`)

- **Версия API:** `/api/*` (текущая ревизия контракта: `v1` внутри `/api/`, `schema_version = 2`)
- **Статус:** Заморожено на Волне 0 (RBAC-матрица и production-bootstrap помечены `PROVISIONAL` по §11.14)
- **Связанные документы:** `ADR-0001`, `ADR-0002`, `ADR-0003`, `docs/contracts/domain-and-engine.md`

---

## 1. Схема базы данных PostgreSQL 17+ (устранение расхождений §2.2 и §6.1–§6.2)

### 1.1 Выявленные и устранённые пробелы §2.2
1. Добавлены таблицы `invites`, `refresh_tokens`, `acceptance_checks`, `seed_history`.
2. В `shift_runs`:
   - `vpp_min` изменён на **`NULL`** (запрещён фиктивный ноль при невозможности расчёта, §6.2);
   - добавлены `project_version`, `engine_version`, `schema_version`, `input_snapshot_jsonb`, `raw_output`, `created_by_user_id`;
   - `bottleneck_load_pct` расширен до `NUMERIC(8, 2)`;
   - добавлен `CHECK` на инвариант `division_by_zero` / `unit_cost_rub IS NULL`.
3. В `project_sheets`: добавлены `schema_version`, `view_level`, `shift_config_jsonb` (хранит `qualityYieldPct`, `reworkUnits`, `defectUnits`, `initialPipelineWip`, `initialWipByEdge`, `singleSharedLogist`, `marksMode`, `controlMarkMinutes`, `planProfile`, `customPlanByMinute`, `defectSequence`, `reworkSequence`, `testDivZeroMode`) и `manual_marks_jsonb`, чтобы round-trip `ProjectDocument` через БД был без потерь.
4. В `loss_cases`: добавлены `node_or_edge_id`, `version` (для независимого OCC), `updated_at`.
5. Все внешние ключи (FK) явно проиндексированы (PostgreSQL не создаёт индексы на FK автоматически).

### 1.2 Канонический SQL DDL

```sql
-- 1. Команды (152-ФЗ: без ФИО, email, телефонов и паспортных данных)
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
    bottleneck_load_pct NUMERIC(8, 2) NULL CHECK (bottleneck_load_pct IS NULL OR bottleneck_load_pct >= 0),
    nzp_qty INT NOT NULL CHECK (nzp_qty >= 0),
    nzp_rub NUMERIC(14, 2) NOT NULL CHECK (nzp_rub >= 0),
    total_cost_rub NUMERIC(14, 2) NOT NULL CHECK (total_cost_rub >= 0),
    revenue_rub NUMERIC(14, 2) NOT NULL CHECK (revenue_rub >= 0),
    profit_rub NUMERIC(14, 2) NOT NULL,
    unit_cost_rub NUMERIC(14, 2) NULL CHECK (unit_cost_rub IS NULL OR unit_cost_rub >= 0),
    division_by_zero BOOLEAN NOT NULL DEFAULT FALSE,
    marks_jsonb JSONB NOT NULL,
    summary_jsonb JSONB NOT NULL,           -- БКИЗП, Ямазуми, финансы, диагностика, status достоверности
    created_by_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (
        (valid_output = 0 AND division_by_zero = TRUE AND unit_cost_rub IS NULL)
        OR (valid_output IS NULL AND unit_cost_rub IS NULL)
        OR (valid_output > 0 AND division_by_zero = FALSE)
    )
);
CREATE INDEX shift_runs_project_sheet_created_idx ON shift_runs (project_id, sheet_key, created_at DESC);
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
    analysis_jsonb JSONB NOT NULL,          -- whys, rootWhyIndex, rootIshikawaBranch, ishikawa6M, d3Containment, d5Action, targetMetric, d8Standardization, linkedOptimizationAction
    status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied')),
    version INT NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX loss_cases_project_sheet_created_idx ON loss_cases (project_id, sheet_key, created_at DESC);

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
CREATE INDEX acceptance_checks_project_created_idx ON acceptance_checks (project_id, created_at DESC);
CREATE INDEX acceptance_checks_run_id_idx ON acceptance_checks (run_id);

-- 10. Учёт версий идемпотентного seed
CREATE TABLE seed_history (
    seed_key VARCHAR(64) PRIMARY KEY,
    seed_version INT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

---

## 2. Единый формат ошибок, пагинация и соглашения сериализации

### 2.1 Единый формат ошибок (§6.1)
Все ошибки `400`, `401`, `403`, `404`, `409`, `422`, `429`, `500`, `503` возвращаются в едином формате JSON на **русском языке** (включая кастомный обработчик `RequestValidationError` FastAPI):

```json
{
  "detail": "Версия проекта устарела. Обновите документ и разрешите конфликт.",
  "code": "VERSION_CONFLICT",
  "field_errors": [
    {
      "field": "body.expected_version",
      "message": "Ожидалась версия 3, на сервере — 4",
      "code": "VERSION_MISMATCH"
    }
  ],
  "meta": {
    "server_version": 4,
    "server_updated_at": "2026-11-27T18:30:00Z"
  }
}
```

#### Канонические коды ошибок `code`
| HTTP | `code` | Когда используется |
|---|---|---|
| `400` | `BAD_REQUEST` | Некорректное бизнес-действие или недопустимый параметр |
| `400` | `AUTH_INVITE_INVALID` | Несуществующий, просроченный, отозванный или исчерпанный invite-код |
| `401` | `AUTH_REQUIRED` | Отсутствует Bearer-токен |
| `401` | `AUTH_INVALID_CREDENTIALS` | Неверный логин или пароль |
| `401` | `AUTH_TOKEN_EXPIRED` | Истёк срок действия access/refresh токена |
| `401` | `AUTH_TOKEN_INVALID` | Некорректная подпись или структура токена |
| `401` | `AUTH_REFRESH_REUSED` | Повторное использование уже отозванного refresh-токена (отзыв семейства) |
| `403` | `FORBIDDEN_ROLE` | Недостаточно прав роли в рамках своей команды |
| `403` | `REGISTRATION_DISABLED` | Публичное создание команды отключено в текущем `AUTH_MODE` |
| `404` | `RESOURCE_NOT_FOUND` | Сущность не найдена ИЛИ принадлежит другой команде (`team_id` isolation) |
| `409` | `VERSION_CONFLICT` | Несовпадение `expected_version` при `PUT /projects/{id}` или `PUT /losses/{id}` |
| `409` | `RESOURCE_ALREADY_EXISTS` | Дубликат `login`, `team.code`, `sheet_key` или `loss.id` |
| `422` | `VALIDATION_ERROR` | Ошибка Pydantic-валидации схемы запроса (`field_errors` обязательны) |
| `429` | `RATE_LIMIT_EXCEEDED` | Превышен лимит запросов (возвращается с заголовком `Retry-After`) |
| `503` | `SERVICE_UNAVAILABLE` | БД недоступна при readiness check |

### 2.2 Соглашение по JSON-ключам (`snake_case` vs `camelCase`)
1. **Верхнеуровневые REST DTO и служебные структуры** (`/api/auth/*`, `/api/teams/*`, метаданные проекта, `/runs`, `/losses`, `/acceptance-check`, `ErrorResponse`): строго **`snake_case`**.
2. **Вложенные структуры модели процесса внутри `sheet` (`shift_config_extra`, `graph`, `manual_marks`, `nzp_items`, `finance`, `safety_personnel`)**: строго **`camelCase`** в точном соответствии с TypeScript-интерфейсами `domain.ts` (`timeValue`, `timeUnit`, `isFastener`, `initialWipByEdge`, `elapsedCycleSec`, `operatorWageRub` и т.д.).
3. Все write-схемы Pydantic v2 объявляют `model_config = ConfigDict(extra="forbid")`. Все ответы явно задают `response_model`; возврат SQLAlchemy ORM напрямую запрещён.

### 2.3 Пагинация и сортировка списков
Все списочные эндпоинты принимают query-параметры:
- `limit`: `int = 20` (`ge=1, le=100`)
- `offset`: `int = 0` (`ge=0`)
- `sort_by`: белый список полей конкретного ресурса
- `sort_order`: `'asc' | 'desc'` (по умолчанию `'desc'`)

Формат ответа списка (`PaginatedResponse[T]`):
```json
{
  "items": [],
  "total": 0,
  "limit": 20,
  "offset": 0
}
```

---

## 3. Согласование `/api/auth/register` vs `/api/teams` + `/invites` + `/join`

Устаревший/неоднозначный маршрут `POST /api/auth/register` из §6 **не создаётся как открытый универсальный endpoint**, поскольку в §6 и §6.1 явно запрещено самостоятельное назначение роли и присоединение по угадываемому `team_code`. Вместо него введены два явных защищённых сценария:
1. **`POST /api/teams`** — создание новой команды и её первого `leader` (управляется `AUTH_MODE`: открыто с rate limit в `demo`, закрыто либо требует `X-Bootstrap-Token` в `production`).
2. **`POST /api/teams/{team_id}/invites`** + **`POST /api/auth/join`** — выпуск одноразового хешированного инвайта лидером и присоединение участника с зафиксированной в инвайте ролью.

---

## 4. Полный реестр REST API-эндпоинтов и Pydantic-схемы

### 4.1 Матрица доступа по ролям (RBAC, `PROVISIONAL` по §11.14)
Обозначения: `Public` (без JWT), `Any` (`leader`, `analyst`, `developer`, `checker`), `L/A/D` (`leader`, `analyst`, `developer`), `L/A/C` (`leader`, `analyst`, `checker`), `L` (`leader`).

| Метод и путь | Доступ | Назначение | Статусы ответа |
|---|---|---|---|
| `GET /api/health/live` | Public | Liveness-проба процесса | `200` |
| `GET /api/health/ready` | Public | Readiness-проба (проверка `SELECT 1` к БД, без секретов/DSN) | `200`, `503` |
| `GET /api/health` | Public | Совместимый алиас readiness (`T12`) | `200`, `503` |
| `POST /api/teams` | Public (по `AUTH_MODE`) + RL | Bootstrap команды + первого `leader` | `201`, `403`, `409`, `422`, `429` |
| `POST /api/teams/{team_id}/invites` | `L` (только свой `team_id`) | Создание invite-кода (plaintext отдаётся 1 раз) | `201`, `401`, `403`, `404`, `422` |
| `GET /api/teams/{team_id}/invites` | `L` (только свой `team_id`) | Список активных/использованных инвайтов (без хеша/кода) | `200`, `401`, `403`, `404` |
| `DELETE /api/teams/{team_id}/invites/{invite_id}` | `L` (только свой `team_id`) | Отзыв invite | `204`, `401`, `403`, `404` |
| `POST /api/auth/join` | Public + RL | Регистрация участника по одноразовому `invite_code` | `201`, `400`, `409`, `422`, `429` |
| `POST /api/auth/login` | Public + RL | Вход по `{ login, password }` | `200`, `401`, `422`, `429` |
| `POST /api/auth/refresh` | Cookie + CSRF header + RL | Ротация refresh-токена и выдача нового JWT | `200`, `401`, `429` |
| `POST /api/auth/logout` | Cookie / Auth | Отзыв семейства refresh-токенов и очистка cookie | `204` |
| `GET /api/auth/me` | `Any` | Профиль текущего пользователя без ПДн | `200`, `401` |
| `GET /api/templates` | `Any` | Преднастроенные шаблоны (`factory_processes`, `furniture_plant`) | `200`, `401` |
| `GET /api/projects` | `Any` | Список проектов только своей команды (пагинация) | `200`, `401`, `422` |
| `POST /api/projects` | `L/A/D` | Создать проект (из шаблона, пустой или из импорта JSON) | `201`, `400`, `401`, `403`, `422` |
| `GET /api/projects/{project_id}` | `Any` | Полный документ проекта и листов (404 при чужом `team_id`) | `200`, `401`, `404` |
| `PUT /api/projects/{project_id}` | `L/A/D` | Атомарное сохранение проекта и `sheets` с проверкой `expected_version` | `200`, `401`, `403`, `404`, `409`, `422` |
| `DELETE /api/projects/{project_id}` | `L` | Удаление проекта команды | `204`, `401`, `403`, `404` |
| `POST /api/projects/{project_id}/runs` | `L/A/D` | Сохранить неизменяемый снимок расчётного прогона | `201`, `401`, `403`, `404`, `422` |
| `GET /api/projects/{project_id}/runs` | `Any` | Список прогонов проекта (пагинация, фильтр `sheet_key`) | `200`, `401`, `404`, `422` |
| `GET /api/projects/{project_id}/runs/{run_id}` | `Any` | Детали конкретного снимка прогона | `200`, `401`, `404` |
| `GET /api/projects/{project_id}/losses` | `Any` | Список карточек потерь / 8D (пагинация, фильтр `sheet_key`, `status`) | `200`, `401`, `404`, `422` |
| `POST /api/projects/{project_id}/losses` | `L/A/D` | Создать карточку потерь / 8D | `201`, `401`, `403`, `404`, `409`, `422` |
| `PUT /api/projects/{project_id}/losses/{loss_id}` | `L/A/D` | Обновить карточку 8D с проверкой `expected_version` | `200`, `401`, `403`, `404`, `409`, `422` |
| `DELETE /api/projects/{project_id}/losses/{loss_id}` | `L/A/D` | Удалить карточку 8D | `204`, `401`, `403`, `404` |
| `POST /api/projects/{project_id}/acceptance-check` | `L/A/C` | Серверная фиксация и аудит проверки приёмки по `run_id` | `201`, `400`, `401`, `403`, `404`, `422` |
| `GET /api/projects/{project_id}/acceptance-checks` | `Any` | История проверок приёмки проекта (пагинация) | `200`, `401`, `404`, `422` |

*RL = Rate Limited.*

---

### 4.2 Детальные контракты Request / Response (Pydantic v2)

#### Health
- `GET /api/health/live` -> `200`: `{ "status": "ok" }`
- `GET /api/health/ready` и `GET /api/health` -> `200`: `{ "status": "ok", "db": "connected" }`; `503`: `ErrorResponse` (`SERVICE_UNAVAILABLE`).

#### Teams & Auth
1. **`POST /api/teams`**
   - Заголовок (обязателен в `AUTH_MODE=production` если настроено): `X-Bootstrap-Token`
   - Request (`TeamBootstrapRequest`):
     - `team_code: str` (`^[a-zA-Z0-9_-]{3,64}$`)
     - `team_title: str` (`min_length=1, max_length=200`)
     - `leader_login: str` (`^[a-zA-Z0-9_.-]{3,64}$`)
     - `password: str` (`min_length=8, max_length=128`)
   - Response `201` (`AuthSessionResponse`) + `Set-Cookie: pf_refresh_token=...; HttpOnly; SameSite=Lax; Path=/api/auth`:
     ```json
     {
       "access_token": "<jwt>",
       "token_type": "bearer",
       "expires_in": 900,
       "user": {
         "id": "uuid",
         "login": "team1_leader",
         "team_id": "uuid",
         "team_code": "campus-713-team-1",
         "team_title": "Команда 1",
         "role": "leader"
       }
     }
     ```
2. **`POST /api/teams/{team_id}/invites`**
   - Request (`InviteCreateRequest`):
     - `role: Literal['leader', 'analyst', 'developer', 'checker']`
     - `expires_in_hours: int = 24` (`ge=1, le=720`)
     - `max_uses: int = 1` (`ge=1, le=50`)
   - Response `201` (`InviteCreateResponse`):
     - `id: UUID`, `team_id: UUID`, `role: str`, `max_uses: int`, `used_count: int`, `expires_at: datetime`, `invite_code: str` *(возвращается только при создании)*.
3. **`GET /api/teams/{team_id}/invites`**
   - Response `200`: `PaginatedResponse[InviteSummaryResponse]` (без `code_hash` и `invite_code`).
4. **`POST /api/auth/join`**
   - Request (`JoinByInviteRequest`):
     - `invite_code: str` (`min_length=8, max_length=256`)
     - `login: str` (`^[a-zA-Z0-9_.-]{3,64}$`)
     - `password: str` (`min_length=8, max_length=128`)
   - Response `201` (`AuthSessionResponse`) + `Set-Cookie: pf_refresh_token=...`.
5. **`POST /api/auth/login`**
   - Request (`LoginRequest`): `{ "login": str, "password": str }`
   - Response `200` (`AuthSessionResponse`) + `Set-Cookie: pf_refresh_token=...`.
6. **`POST /api/auth/refresh`**
   - Требует cookie `pf_refresh_token` и заголовок `X-Requested-With: XMLHttpRequest`.
   - Response `200` (`AuthSessionResponse`) + обновлённая `Set-Cookie: pf_refresh_token=...`.
7. **`POST /api/auth/logout`**
   - Требует заголовок `X-Requested-With: XMLHttpRequest` (если используется cookie).
   - Response `204 No Content` + очистка cookie `pf_refresh_token`.
8. **`GET /api/auth/me`**
   - Response `200` (`UserProfileResponse`): `{ "id", "login", "team_id", "team_code", "team_title", "role" }`.

#### Templates & Projects
1. **`GET /api/templates`**
   - Response `200`: `{ "items": [ { "template_code": "factory_processes", "title": "...", "description": "...", "project": ProjectPayloadSchema }, ... ] }`.
2. **`GET /api/projects`**
   - Query: `limit`, `offset`, `sort_by in ('updated_at', 'created_at', 'name')`, `sort_order`.
   - Response `200`: `PaginatedResponse[ProjectListItemResponse]`:
     - `id`, `team_id`, `name`, `template_code`, `schema_version`, `active_sheet_id`, `sheets_count`, `version`, `created_at`, `updated_at`.
3. **`POST /api/projects`**
   - Request (`ProjectCreateRequest`):
     - `name: str` (`min_length=1, max_length=200`)
     - `source: Literal['template', 'empty', 'import']`
     - `template_code: Optional[Literal['factory_processes', 'furniture_plant']]` (обязателен при `source == 'template'`)
     - `initial_document: Optional[ProjectDocumentImportSchema]` (обязателен при `source == 'import'`; проходит строгую валидацию графа/времени/денег/152-ФЗ)
   - Response `201`: `ProjectDetailResponse`.
4. **`GET /api/projects/{project_id}`**
   - Response `200` (`ProjectDetailResponse`):
     ```json
     {
       "id": "uuid",
       "team_id": "uuid",
       "name": "Фабрика процессов — Команда 1",
       "template_code": "factory_processes",
       "schema_version": 2,
       "active_sheet_id": "shift_1",
       "compare_baseline_sheet_id": "shift_2_3",
       "version": 1,
       "created_at": "2026-11-27T18:00:00Z",
       "updated_at": "2026-11-27T18:00:00Z",
       "sheets": [
         {
           "id": "shift_1",
           "name": "1-я смена (Текущее)",
           "schemaVersion": 2,
           "viewLevel": "stations",
           "shiftConfig": { "...": "camelCase поля ShiftConfig" },
           "groups": [],
           "nodes": [],
           "edges": [],
           "stickies": [],
           "manualMarks": [],
           "nzpItems": [],
           "safety": {},
           "personnel": {},
           "finance": {},
           "testDivZeroMode": false
         }
       ],
       "losses": []
     }
     ```
5. **`PUT /api/projects/{project_id}`**
   - Request (`ProjectUpdateRequest`):
     - `expected_version: int` (`ge=1`)
     - `name: str` (`min_length=1, max_length=200`)
     - `schema_version: int = 2`
     - `active_sheet_id: str`
     - `compare_baseline_sheet_id: Optional[str]`
     - `sheets: list[ProcessSheetSchema]` (`min_length=1, max_length=30`)
     - *(Поле `losses` в `PUT /projects/{id}` не принимается/не перезаписывается во избежание гонок; для карточек 8D используются `/losses*`.)*
   - Валидация на бэкенде: проверка уникальности `sheet.id`, неотрицательности чисел, допустимости `timeUnit in ('сек', 'мин', None)`, наличия `active_sheet_id` в `sheets`.
   - Response `200`: `ProjectDetailResponse` (с увеличенным `version` и актуальным массивом `losses` из БД).
   - Response `409`: `ErrorResponse` (`code: "VERSION_CONFLICT"`, `meta: { "server_version": int, "server_updated_at": str }`).
6. **`DELETE /api/projects/{project_id}`**
   - Response `204 No Content`.

#### Shift Runs (Immutable Snapshots)
1. **`POST /api/projects/{project_id}/runs`**
   - Request (`ShiftRunCreateRequest`):
     - `sheet_key: str`
     - `project_version: int` (`ge=1`)
     - `engine_version: str` (`min_length=1, max_length=32`)
     - `schema_version: int` (`ge=1`)
     - `input_hash: str` (`^[a-f0-9]{64}$`)
     - `input_snapshot: dict` (валидируется на максимальный размер и структуру)
     - `valid_output: Optional[int]` (`ge=0`)
     - `raw_output: Optional[int]` (`ge=0`)
     - `vpp_min: Optional[Decimal]` (`ge=0`, `max_digits=10, decimal_places=2`; **NULL если не вычислено**)
     - `bottleneck_node: Optional[str]`
     - `bottleneck_load_pct: Optional[Decimal]` (`ge=0`, `max_digits=8, decimal_places=2`)
     - `nzp_qty: int` (`ge=0`)
     - `nzp_rub: Decimal` (`ge=0`, `max_digits=14, decimal_places=2`)
     - `total_cost_rub: Decimal` (`ge=0`, `max_digits=14, decimal_places=2`)
     - `revenue_rub: Decimal` (`ge=0`, `max_digits=14, decimal_places=2`)
     - `profit_rub: Decimal` (`max_digits=14, decimal_places=2`)
     - `unit_cost_rub: Optional[Decimal]` (`ge=0`, `max_digits=14, decimal_places=2`)
     - `division_by_zero: bool`
     - `marks: list[ComputedShiftMarkSchema]`
     - `summary: dict`
   - Серверный инвариант (при нарушении — `422 VALIDATION_ERROR`):
     - если `valid_output == 0`, то `division_by_zero` обязан быть `true`, а `unit_cost_rub` обязан быть `None`;
     - если `valid_output is None`, то `unit_cost_rub` обязан быть `None`;
     - если `valid_output > 0`, то `division_by_zero` обязан быть `false`.
   - Response `201`: `ShiftRunResponse`.
2. **`GET /api/projects/{project_id}/runs`**
   - Query: `sheet_key: Optional[str]`, `limit`, `offset`, `sort_by in ('created_at', 'valid_output', 'vpp_min')`, `sort_order`.
   - Response `200`: `PaginatedResponse[ShiftRunSummaryResponse]` (без тяжеловесного `input_snapshot`).
3. **`GET /api/projects/{project_id}/runs/{run_id}`**
   - Response `200`: `ShiftRunResponse` (полный снимок с `input_snapshot`, `marks`, `summary`).

#### Loss Cases (8D)
1. **`GET /api/projects/{project_id}/losses`**
   - Query: `sheet_key: Optional[str]`, `status: Optional[Literal['draft','applied']]`, `limit`, `offset`, `sort_by in ('updated_at','created_at')`, `sort_order`.
   - Response `200`: `PaginatedResponse[LossCaseResponse]`.
2. **`POST /api/projects/{project_id}/losses`**
   - Request (`LossCaseCreateRequest`): optional client `id: Optional[UUID]` (для идемпотентности офлайн-outbox), `sheet_key`, `node_or_edge_id`, `node_title`, `muda_type`, `observation`, `analysis` (`whys`, `rootWhyIndex`, optional `rootIshikawaBranch`, `ishikawa6M`, `d3Containment`, `d5Action`, `targetMetric`, `d8Standardization`, `linkedOptimizationAction`), `status`.
   - Response `201`: `LossCaseResponse`.
3. **`PUT /api/projects/{project_id}/losses/{loss_id}`**
   - Request (`LossCaseUpdateRequest`): `expected_version: int`, `node_or_edge_id`, `node_title`, `muda_type`, `observation`, `analysis` (including optional `rootIshikawaBranch`), `status`.
   - Response `200`: `LossCaseResponse` (или `409 VERSION_CONFLICT` с `meta`).
4. **`DELETE /api/projects/{project_id}/losses/{loss_id}`**
   - Response `204 No Content`.

#### Acceptance Check (БСА-5.2)
1. **`POST /api/projects/{project_id}/acceptance-check`**
   - Request (`AcceptanceCheckRequest`):
     - `run_id: UUID` (должен принадлежать этому `project_id`, иначе `404 RESOURCE_NOT_FOUND`)
     - `sheet_key: str` (должен совпадать с `run.sheet_key` и существовать в проекте)
   - Серверная логика: читает `project.version`, лист `project_sheets` (`time_unit_confirmed`, `target_output`, `vpp_limit_min`) и неизменяемый `shift_runs` (`valid_output`, `vpp_min`, `division_by_zero`, `summary_jsonb`), вычисляет 4 обязательных критерия приёмки:
     1. `output_ok`: `valid_output is not None and valid_output >= sheet.target_output` (для базовой ФП >= 10)
     2. `vpp_ok`: `vpp_min is not None and vpp_min <= sheet.vpp_limit_min` (для базовой ФП <= 10 мин)
     3. `time_unit_confirmed_ok`: `sheet.time_unit_confirmed is True`
     4. `no_div_zero_ok`: `division_by_zero is False`
   - Сохраняет запись в `acceptance_checks` и возвращает `201 Created`:
     ```json
     {
       "id": "uuid",
       "project_id": "uuid",
       "run_id": "uuid",
       "sheet_key": "shift_2_3",
       "document_version": 3,
       "passed": true,
       "criteria": {
         "output_ok": true,
         "actual_output": 10,
         "target_output": 10,
         "output_deviation": 0,
         "vpp_ok": true,
         "actual_vpp_min": "8.80",
         "vpp_limit_min": "10.00",
         "vpp_deviation_min": "-1.20",
         "time_unit_confirmed_ok": true,
         "no_div_zero_ok": true
       },
       "checked_by_user_id": "uuid",
       "created_at": "2026-11-27T18:45:00Z"
     }
     ```
2. **`GET /api/projects/{project_id}/acceptance-checks`**
   - Query: `limit`, `offset`, `sheet_key`.
   - Response `200`: `PaginatedResponse[AcceptanceCheckResponse]`.

---

## 5. Дополнение совместимости числовых фактов и удаления листов (2026-11-28)

Принято оркестратором в Task 3 `docs/plans/2026-11-28-app-completion.md`:
числовые факты/финансы из канонической модели не ограничиваются дискретной
симуляцией. Это дополнение имеет приоритет над прежними INT-описаниями соответствующих полей.

- В документе листа `nzpItems[].qtyStart/qtyEnd`, `manualMarks[].plan/fact`,
  `shiftConfig.defectUnits/reworkUnits` принимают конечные неотрицательные дроби;
  `ComputedShiftMark.deviation` — конечное знаковое число;
  `finance.depreciationPeriodShifts` — конечное число не меньше 1, включая дроби.
  Эти поля остаются JSON-числами. Персонал, партии, события безопасности и прочие
  целочисленные ресурсные параметры не расширяются. DES отдельно проверяет свою дискретную область.
- `shift_runs.valid_output` (с прежней nullable-семантикой), `shift_runs.nzp_qty`,
  `shift_runs.vpp_min` и `shift_runs.bottleneck_load_pct`
  сохраняются как `NUMERIC(38,18)` через `Decimal`: не более 20 цифр в целой части
  и 18 после точки, всего не более 38. API отклоняет избыток точности с
  `422 VALIDATION_ERROR` и указанием поля до записи в БД; не округляет факты.
  Для передачи всей точности клиент может использовать десятичные строки.
  DTO ответов прогонов возвращают эти Decimal-поля строками; `raw_output` остаётся INT.
  ВПП и загрузка не округляются как деньги: например, `10/60` минут сохраняются
  как `0.16666666666666666`, а `1000/7` процентов — как `142.85714285714286`.
  Денежные поля сохраняют прежние `NUMERIC(14,2)` и запрет скрытого округления.
- `criteria.actual_output` и `criteria.output_deviation` новой проверки приёмки
  возвращаются десятичными строками либо `null`, чтобы аудит не терял точность.
  Старые записи аудита могут содержать JSON-числа; числовой transport читает оба вида.
- Миграция `0002` расширяет существующие столбцы без потери целых значений
  и прежних двухзначных ВПП/загрузок.
  Downgrade блокирует таблицу и отказывается от сужения при дробных значениях или
  выходе за диапазон INT; для ВПП/загрузки также проверяет точную представимость
  в прежних `NUMERIC(10,2)` / `NUMERIC(8,2)`. Данные не округляются и не удаляются автоматически.
- `PUT /projects/{id}` блокирует строку проекта, как создание 8D-карточки, и
  до изменения версии проверяет все сохранённые `loss_cases.sheet_key`.
  Удаление листа со связанными карточками возвращает `422 VALIDATION_ERROR`
  (`field_errors[].code = SHEET_HAS_LOSSES`), сохраняя версию, листы и карточки.
  Сначала нужно удалить карточки отдельным API и дождаться подтверждения.
  Оставшиеся `refSheetId` на удаляемый лист также блокируют запрос.
  Неизменяемые исторические runs/acceptance сохраняются со снимками.
- `LossAnalysis.rootWhyIndex = -1` означает, что причина из `whys` не выбрана;
  корень 6M может быть выбран отдельно по §6. Любой неотрицательный индекс
  должен ссылаться на имеющийся элемент `whys`; индексы меньше -1 запрещены.

## 6. Источник коренной причины 6M (дополнение 2026-11-28)

**Контракт принят; реализация ещё не принята проверками.** Основание и план:
[источник 8D](../plans/2026-11-28-ishikawa-root-source.md),
[доменный контракт, §2.2](domain-and-engine.md#22-источник-коренной-причины-8d-дополнение-2026-11-28).

- `LossAnalysis.rootIshikawaBranch` — optional
  `Literal['Люди','Оборудование','Материалы','Методы','Среда','Измерения'] | null`.
  Поле передаётся внутри `analysis` в POST/PUT/GET карточки, а в
  `LossDocument` — на верхнем уровне карточки в GET проекта и
  `initial_document.losses` при импорте. Оно сохраняется в существующем
  `analysis_jsonb`; SQL-колонки, Alembic/IndexedDB-миграции и изменение
  `schemaVersion = 2` не требуются.
- При ненулевой выбранной ветке `rootWhyIndex` равен -1 и
  `ishikawa6M[rootIshikawaBranch]` непусто после `trim`. При отсутствии/`null`
  сохраняются прежние правила -1/индекса в `whys`. Неизвестная категория,
  пустая выбранная ветка и оба источника одновременно дают
  `422 VALIDATION_ERROR` до записи. `whys` остаётся массивом до пяти строк и
  не переписывается при выборе 6M.
- Новые клиенты при POST/PUT передают `rootIshikawaBranch` явно: категорию
  либо `null`, в том числе при снятии выбора/переходе к why. Сервер принимает
  старые POST/import и старые PUT карточек без выбранной ветки с отсутствующим
  полем. Отсутствие и `null` эквивалентны при чтении; в JSONB отсутствие
  `null` допустимо.
- Если сохранённая карточка содержит выбранную ветку 6M, а PUT вообще не
  содержит `analysis.rootIshikawaBranch`, сервер отклоняет запрос с
  `422 VALIDATION_ERROR` и `field_errors` по этому пути: старый клиент не
  должен молча стереть неизвестный источник. Карточка и версия не меняются.
  Проверяется присутствие поля (`model_fields_set`), а не только его значение;
  явный `null` от нового клиента снимает выбор. Обычный OCC остаётся прежним.
- Legacy строки `whys` с префиксом `Исикава (...)` остаются обычным текстом,
  без автоматической классификации/миграции. Отдельные DTO, GET проекта,
  импорт и IndexedDB/outbox сохраняют выбранный источник и все строки без
  потерь. Порядок внедрения: backend, затем frontend/PWA; старый backend
  с `extra='forbid'` новое поле не принимает.
