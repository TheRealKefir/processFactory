# Конструктор производства — Цифровой двойник Фабрики процессов

Автономный offline-first PWA-конструктор производственных процессов (DAG), КПСЦ (VSM), дискретно-событийной симуляции смены, финансового анализа и Lean 8D с синхронизацией через FastAPI + PostgreSQL 17.

> **Фактический статус на 28.11.2026:** Реализованы расчётное ядро с конечным DES и оптимизатором, FastAPI/PostgreSQL, редактор и интерфейс метрик/8D, Vite/PWA. Полный контейнерный стек запускается; smoke-проверка единого origin пройдена. Последние подтверждённые проверки: 355 тестов ядра и 65 backend-тестов на PostgreSQL 17. Идёт заключительная браузерная проверка и исправление UI/offline-интеграции; готовность всего продукта ещё не объявлена. Подробные доказательства и оставшиеся задачи: [docs/PROGRESS.md](docs/PROGRESS.md).

> **Объём разработки:** Встроенные шаблоны процессов («Фабрика процессов 10 РМ / 58 шагов» и «Мебельный завод») и их seed **отложены на следующий этап**. Согласованный продукт — универсальный конструктор с созданием проектов и листов с нуля, редактированием графа, НЗП, финансами, 8D и экспортом/импортом JSON. `GET /api/templates` возвращает `{ "items": [] }`; интерфейс объясняет отсутствие встроенных шаблонов.

---

## Запуск в Windows через Docker Desktop

Установите Docker Desktop с Linux-контейнерами и WSL 2. Настройки приложения находятся в локальном `.env` в корне проекта; при новой установке создайте его по примеру `.env.example`. Node.js, Python и PostgreSQL на Windows для этого режима не нужны.

Запустите `start-docker.cmd` двойным щелчком или из терминала. Скрипт при необходимости запускает Docker Desktop, ожидает готовности Linux-движка и собирает весь стек `db`, `api`, `web`. Приложение: **http://localhost:3000**, API: **http://localhost:3000/api/docs**. Повторный запуск применяет изменения исходников. Для остановки используйте `stop-docker.cmd`.

Используется фиксированный Compose-проект `processfactory`; данные БД хранятся в томе `processfactory_pgdata` и сохраняются при остановке. Настройки и пароли из `.env` не добавляйте в Git. При переносе этой установки сохранена резервная копия `.runtime/docker-migration/processFactory-before-docker.dump`; исходный кластер `.runtime/pgdata` остаётся на месте. Локальный стенд ниже и Docker используют один веб-порт: перед переходом остановите текущий режим его скриптом.

## Запуск подготовленного стенда в Windows без Docker

Из корня проекта запустите `start-local.cmd` двойным щелчком или из терминала. Приложение: **http://localhost:3000**, API: **http://localhost:3000/api/docs**. Для остановки используйте `stop-local.cmd`; данные БД сохраняются. Повторный запуск использует уже работающие процессы этого проекта; занятые чужими процессами порты требуют освобождения.

Стенд использует PostgreSQL 17 в `.runtime/pgsql`, кластер `.runtime/pgdata`, Python 3.13 в `.runtime/python`, окружение `backend/.venv-windows`, установленные Windows-зависимости `frontend/node_modules` и сборку `frontend/dist`. PostgreSQL слушает `127.0.0.1:55441`, API — `127.0.0.1:8000`, веб-интерфейс — `127.0.0.1:3000`. Эти компоненты должны быть подготовлены до запуска; скрипты не устанавливают их автоматически.

Для PostgreSQL на этой Windows нужен путь без кириллицы: используется локальная junction-ссылка на тот же `.runtime`, её абсолютный путь записан в `.runtime/postgres-root.txt`. Скрипты читают этот файл для запуска и остановки БД; без него используют `.runtime` напрямую. При переносе проекта обновите ссылку и файл, сохранив прежний кластер данных.

Настройки и пароль демо-учётных записей находятся только в локальном `.runtime/local-env.json`: `DATABASE_URL`, `JWT_SECRET_KEY`, `AUTH_MODE`, `COOKIE_SECURE`, `DEMO_SEED_PASSWORD`. Скрипт передаёт их дочерним процессам без изменения системных переменных. Каталоги окружения и секреты исключены из Git. Для входа можно использовать `team1_leader` и значение `DEMO_SEED_PASSWORD` либо создать новую команду в интерфейсе.

После изменения frontend пересоберите его командой `start-local.cmd -Build` (если стенд уже работает, предварительно остановите его). Журналы запуска: `.runtime/postgres.log`, `.runtime/api.log`, `.runtime/api.err.log`, `.runtime/web.log`, `.runtime/web.err.log`. При ошибке запуска они помогают определить причину; `stop-local.cmd` останавливает только процессы, принадлежность которых подтверждена локальным окружением и путями проекта.

## Быстрый старт (Docker Compose, единая точка входа)

1. При необходимости скопируйте файл переменных окружения:
   ```bash
   cp .env.example .env
   ```
   *(В `.env.example` заданы демо-настройки для локального учебного стенда: `AUTH_MODE=demo`, `COOKIE_SECURE=false`, `WEB_PORT=3000`. Необязательный `DEMO_SEED_PASSWORD` задаётся локально до первого запуска, если нужны готовые ролевые учётные записи. Без него новую команду можно создать через интерфейс. В production смените `POSTGRES_PASSWORD`, `JWT_SECRET_KEY` длиной ≥ 32 символов, задайте `COOKIE_SECURE=true`, `AUTH_MODE=production` и `BOOTSTRAP_TOKEN`.)*

2. Соберите и запустите весь стек (`db`, `api`, `web`) одной командой:
   ```bash
   docker compose -p processfactory --env-file .env up -d --build --wait --wait-timeout 180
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
