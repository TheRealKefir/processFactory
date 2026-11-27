# Конструктор производства — Цифровой двойник Фабрики процессов

Автономный offline-first PWA-конструктор производственных процессов (DAG), КПСЦ (VSM), дискретно-событийной симуляции смены, финансового анализа и Lean 8D с синхронизацией через FastAPI + PostgreSQL 17.

> **Фактический статус на 28.11.2026:** Реализованы расчётное ядро с конечным DES и оптимизатором, FastAPI/PostgreSQL, редактор и интерфейс метрик/8D, Vite/PWA. Полный контейнерный стек запускается; smoke-проверка единого origin пройдена. Последние подтверждённые проверки: 355 тестов ядра и 65 backend-тестов на PostgreSQL 17. Идёт заключительная браузерная проверка и исправление UI/offline-интеграции; готовность всего продукта ещё не объявлена. Подробные доказательства и оставшиеся задачи: [docs/PROGRESS.md](docs/PROGRESS.md).

> **Объём разработки:** Встроенные шаблоны процессов («Фабрика процессов 10 РМ / 58 шагов» и «Мебельный завод») и их seed **отложены на следующий этап**. Согласованный продукт — универсальный конструктор с созданием проектов и листов с нуля, редактированием графа, НЗП, финансами, 8D и экспортом/импортом JSON. `GET /api/templates` возвращает `{ "items": [] }`; интерфейс объясняет отсутствие встроенных шаблонов.

---

## Быстрый старт (Docker Compose, единая точка входа)

1. При необходимости скопируйте файл переменных окружения:
   ```bash
   cp .env.example .env
   ```
   *(В `.env.example` заданы демо-настройки для локального учебного стенда: `AUTH_MODE=demo`, `COOKIE_SECURE=false`, `WEB_PORT=3000`. Необязательный `DEMO_SEED_PASSWORD` задаётся локально до первого запуска, если нужны готовые ролевые учётные записи. Без него новую команду можно создать через интерфейс. В production смените `POSTGRES_PASSWORD`, `JWT_SECRET_KEY` длиной ≥ 32 символов, задайте `COOKIE_SECURE=true`, `AUTH_MODE=production` и `BOOTSTRAP_TOKEN`.)*

2. Соберите и запустите весь стек (`db`, `api`, `web`) одной командой:
   ```bash
   docker compose up --build
   ```
   Или с явным файлом `.env.example` без копирования:
   ```bash
   docker compose --env-file .env.example up --build
   ```

3. Откройте в браузере:
   - Приложение (единый origin): **http://localhost:3000** (порт задаётся переменной `WEB_PORT`)
   - Проверка готовности API через Nginx: **http://localhost:3000/api/health/ready**
   - Swagger UI (OpenAPI): **http://localhost:3000/api/docs**

### Архитектура контейнеров
- **`db`** (`postgres:17-alpine`) — PostgreSQL 17 с персистентным томом `pgdata` и TCP-healthcheck (`pg_isready -h localhost`).
- **`api`** (`python:3.12-slim`, непривилегированный пользователь `appuser`) — FastAPI + SQLAlchemy 2.0 async; при старте применяет миграции Alembic и, при заданном `DEMO_SEED_PASSWORD`, идемпотентный seed демо-команд под `pg_advisory_xact_lock`. Готовность проверяется через `/api/health/ready`.
- **`web`** (`node:22-alpine` → `nginx:1.27-alpine`, непривилегированный пользователь `nginx`, внутренний порт `8080`) — собирает React/Vite/PWA-статику, раздаёт SPA с `no-cache` для `sw.js`/`manifest.webmanifest`/`index.html`, `immutable` для `/assets/` и `workbox-*.js`, и проксирует `/api/*` на `http://api:8000` (единый origin без проблем с CORS и регистрацией Service Worker на `http://localhost`). Наружу публикуется только `WEB_PORT`.

Runtime-зависимости backend зафиксированы с хешами в `backend/requirements.lock`, frontend использует `npm ci` и `package-lock.json`. После намеренного изменения Python-зависимостей обновите lock из каталога `backend/`: `uv pip compile pyproject.toml --python-version 3.12 --universal --generate-hashes --no-annotate --output-file requirements.lock`; затем повторите backend-тесты и контейнерную сборку.

Для разработки frontend с Vite и контейнерным API можно отдельно опубликовать БД/API только на loopback:

```bash
docker compose -p process-factory-preview --env-file .env.example -f docker-compose.yml -f docker-compose.dev.yml up -d --build --wait db api
```

API доступен на `http://127.0.0.1:8000`, PostgreSQL — `127.0.0.1:55441`. `PF_DEV_API_PORT` и `PF_DEV_DB_PORT` меняют эти порты. Отдельное имя проекта хранит данные в своём томе `process-factory-preview_pgdata` и не затрагивает обычный стек.

После запуска полного стека проверка единого origin, readiness БД, Swagger, SPA fallback, кэширования бандлов и PWA выполняется из корня проекта: `python3 scripts/smoke_stack.py --url http://127.0.0.1:3000`.

---

## Демо-учётные записи и 152-ФЗ

В соответствии с `ADR-0003` и требованиями **152-ФЗ «О персональных данных»**, в системе запрещены сбор, хранение и логирование ФИО, email, телефонов и паспортных данных. Используются только обезличенные ролевые учётные записи с изоляцией по `team_id`:

- **Команда 1 (`team1`):**
  - `team1_leader` — руководитель команды (создание/удаление проектов, генерация invite-кодов, запуск приёмки)
  - `team1_analyst` — аналитик (редактирование моделей, фиксация прогонов, 8D, запуск приёмки)
  - `team1_developer` — разработчик (редактирование моделей, фиксация прогонов, 8D)
  - `team1_checker` — независимый проверяющий (чтение отчётов, запуск проверки приёмки)
- **Команда 2 (`team2`):**
  - `team2_leader` — руководитель второй команды (для проверки изоляции ресурсов `team_id`)

Демо-учётные записи создаются **только при явно заданном `DEMO_SEED_PASSWORD`** в режиме `AUTH_MODE=demo`; все получают этот пароль. Сид не перезаписывает существующие команды и пароли. После смены переменной уже созданные пароли остаются прежними. Если переменная пуста, используйте публичную регистрацию новой команды или локальный «Гостевой режим» без сервера. Пароли не хранятся в исходном коде.

---

## Локальная разработка (без Docker для app/web)

### Требования к окружению
- **Node.js LTS `22.x` или `24.x`** (рекомендуется для Vite 8, Vitest 5 и Playwright).
  > **Примечание для Node 25 (`v25.x`):** в Node 25 включён экспериментальный глобальный `localStorage`, конфликтующий с JSDOM в Vitest. Если локально установлен Node 25, запускайте тесты с флагом:
  > ```bash
  > NODE_OPTIONS='--no-experimental-webstorage' npm test
  > ```
- **Python `3.12` / `3.13`** (`requires-python = ">=3.12,<3.14"`).

### Backend (`backend/`)
```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"

# DATABASE_URL должен указывать на доступную PostgreSQL.
# Compose-сервис db доступен только внутри его сети; для локальных проверок см. ниже.
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# Проверки качества и тесты
ruff check .
mypy app
pytest -v
```

### Изолированные backend-тесты на PostgreSQL 17

Тестовая БД запускается отдельным Compose-проектом, публикуется только на `127.0.0.1:55440` и использует временное хранилище. Основной том `pgdata` приложения не затрагивается. Каждый integration-тест создаёт собственную схему и удаляет только её.

```bash
docker compose -p process-factory-test -f docker-compose.test.yml up -d --wait
cd backend
TEST_DATABASE_URL=postgresql+psycopg://process_factory_test:process_factory_test_only@127.0.0.1:55440/process_factory_test .venv/bin/python -m pytest -v
cd ..
docker compose -p process-factory-test -f docker-compose.test.yml down
```

`PF_TEST_DB_PORT` и `PF_TEST_DB_PASSWORD` позволяют переопределить тестовые порт и пароль; измените URL тестов соответственно. Остановка тестового контейнера удаляет его временные данные. Команды `down -v` для основного приложения не нужны.

### Frontend (`frontend/`)
```bash
cd frontend
npm ci

# Dev-сервер Vite
npm run dev

# Проверка типов, unit/property-тесты и E2E
npm run typecheck
npm test
npm run test:e2e
```
