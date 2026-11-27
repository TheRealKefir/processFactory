# Верификация технологического стека и совместимости (Волна 0)

> **Дата проверки:** 27.11.2026  
> **Основание:** `MASTER_SPEC_FOR_AGENTS.md` (§1.1, §6)  
> **Локальная среда (контекст):** macOS, Node `v25.8.2`, Python `3.13.7`, Docker `29.9.3`  
> **Целевой Docker-рантайм:** Python `3.12`, PostgreSQL `17-alpine`, Nginx, React `18+` / TypeScript / Vite  

---

## 1. Краткий вывод

Весь стек из §1.1 `MASTER_SPEC_FOR_AGENTS.md` актуален и совместим, но **несколько мажорных обновлений и различий между локальной средой и Docker несут критичные подводные камни**, которые необходимо зафиксировать в ADR / конфигурации до старта кодирования Волны 1:

1. **Локальный Node `v25.8.2` (odd Current) против LTS (`22.x`/`24.x`):** Node 25 включает экспериментальный глобальный `localStorage` (конфликтует с JSDOM/Happy DOM в Vitest без `--no-experimental-webstorage`) и вызывает проблемы/зависания в связке Vitest + Playwright. **В Docker frontend-сборщике и CI использовать Node 22/24 LTS**, а для локальной разработки задокументировать LTS (или `NODE_OPTIONS='--no-experimental-webstorage'`).
2. **TypeScript `7.0.2` (нативный компилятор на Go) vs `5.x`/`6.0`:** Стабильный TS 7.0 превратил все устаревшие опции TS 6.0 (`baseUrl`, `node10`, `es5`, `outFile`) в жёсткие ошибки и удалил JS compiler API. Инструменты, опирающиеся на старый JS API TypeScript, могут требовать TS `5.9`/`6.0` — версию TS в `frontend/package.json` стоит зафиксировать осознанно (рекомендуется проверить совместимость плагинов при инициализации Волны 1 или стартовать с `~6.0` / `^7.0` после smoke-проверки).
3. **SQLAlchemy `2.0.58` (или `2.1.9`) + `psycopg[binary,pool]` (`3.3.9`):** SQLAlchemy `create_async_engine("postgresql+psycopg://...")` **автоматически использует собственный `AsyncAdaptedQueuePool`**, а не `psycopg_pool.AsyncConnectionPool`. Прямое подключение `psycopg_pool` не требуется и без специального `creator` не нужно; в `async_sessionmaker` обязательно задать `expire_on_commit=False`. Для `backend/Dockerfile` предпочтителен `python:3.12-slim` (glibc), так как на `alpine` (`musl`) сборка C-расширений сложнее (хотя `psycopg[binary]` и публикует `musllinux`-колёса).
4. **Alembic async + FastAPI `lifespan` + `pg_advisory_lock`:** Вызов `command.upgrade(cfg, "head")` напрямую внутри async `lifespan` падает с `RuntimeError: asyncio.run() cannot be called from a running event loop`. Необходимо использовать официальный паттерн *connection sharing* через `cfg.attributes["connection"] = connection` и `await connection.run_sync(command.upgrade, cfg, "head")` с advisory lock внутри миграционной/bootstrap-транзакции.
5. **Nginx + `vite-plugin-pwa`:**
   - В Nginx `location /api/` директива `proxy_pass http://api:8000;` **должна быть без завершающего `/`**, иначе Nginx обрежет префикс `/api/` и сломает все маршруты FastAPI.
   - Файлы `sw.js`, `registerSW.js`, `manifest.webmanifest`, `index.html` обязаны отдаваться с `Cache-Control: no-cache, no-store, must-revalidate`.
   - В `vite-plugin-pwa` для `/api/*` необходимо задать `navigateFallbackDenylist: [/^\/api\//]` и `runtimeCaching` с `handler: 'NetworkOnly'` (без слепого Workbox `backgroundSync`, так как по §6.0 офлайн-мутации идут через собственный IndexedDB outbox с проверкой `version` и разрешением конфликтов `409`).
6. **`httpx` (`0.28.1`) + `pytest-asyncio` (`1.5.0`):** `AsyncClient(app=...)` удалён — требуется `AsyncClient(transport=ASGITransport(app=app), base_url="http://test")`. `ASGITransport` **не запускает `lifespan` FastAPI** (нужен `asgi-lifespan` при интеграционных тестах с lifespan). В `pytest-asyncio` `1.x` удалена переопределяемая фикстура `event_loop` — требуется `asyncio_default_fixture_loop_scope` в `pyproject.toml`.
7. **`postgres:17-alpine` healthcheck:** `pg_isready` без `-h localhost` проверяет Unix-сокет и ложно проходит на временном сервере во время `initdb` до запуска TCP. Обязательно использовать `pg_isready -h localhost -U $${POSTGRES_USER} -d $${POSTGRES_DB}`.

---

## 2. Матрица актуальных версий и совместимости

### 2.1 Frontend и E2E

| Пакет / Инструмент | Актуальная стабильная версия (на 27.11.2026) | Целевое требование стека | Подтверждённый источник |
|---|---|---|---|
| **Node.js** (сборка / тесты) | LTS `22.x` / `24.x`; локально `v25.8.2` | Vite 7/8: `20.19+` или `22.12+`; Playwright 1.65: `22.x / 24.x / 26.x` | [Vite](https://vite.dev/), [Playwright](https://playwright.dev/) |
| **React** (`react`, `react-dom`) | `19.3.1` (ветка `19.x`; `18.3` — переходная) | `React 18+` | [react.dev](https://react.dev/), [npm: react](https://www.npmjs.com/package/react) |
| **Vite** | `8.3.8` (на базе Rolldown / Oxc) | Vite | [vite.dev](https://vite.dev/), [npm: vite](https://www.npmjs.com/package/vite) |
| **`@vitejs/plugin-react`** | `6.3.0` | Поддерживает React 18 и React 19 | [npm: @vitejs/plugin-react](https://www.npmjs.com/package/@vitejs/plugin-react) |
| **TypeScript** | `7.0.2` (нативный Go-компилятор *Corsa*; `6.0` — переходная) | TypeScript (`strict: true`) | [typescriptlang.org](https://www.typescriptlang.org/), [npm: typescript](https://www.npmjs.com/package/typescript) |
| **`vite-plugin-pwa`** | `2.0.0` (Workbox v7) | `vite: ^3.1.0 .. ^8.0.0`, Node `>=20.19.0` | [vite-pwa-org.netlify.app](https://vite-pwa-org.netlify.app/), [npm: vite-plugin-pwa](https://www.npmjs.com/package/vite-plugin-pwa) |
| **`idb`** | `8.0.4` | IndexedDB wrapper со строгим `DBSchema` | [npm: idb](https://www.npmjs.com/package/idb) |
| **Vitest** | `5.1.2` (`4.x` также активна) | Vitest 5: Node `>=22.12.0`, Vite `>=6.4.0` (peerDep) | [vitest.dev](https://vitest.dev/), [npm: vitest](https://www.npmjs.com/package/vitest) |
| **`@testing-library/react`** | `16.3.3` | `16.x+` обязателен для React 19 | [npm: @testing-library/react](https://www.npmjs.com/package/@testing-library/react) |
| **`fast-check`** (+ `@fast-check/vitest`) | `4.11.0` | Property-based тесты в Vitest | [fast-check.dev](https://fast-check.dev/), [npm: fast-check](https://www.npmjs.com/package/fast-check) |
| **`@playwright/test`** | `1.65.1` | Node `22.x / 24.x / 26.x` (Node 20 снят с тестов) | [playwright.dev](https://playwright.dev/), [npm: @playwright/test](https://www.npmjs.com/package/@playwright/test) |
| **`jspdf`** | `4.2.1` | Опциональный программный PDF | [npm: jspdf](https://www.npmjs.com/package/jspdf) |
| **`html-to-image`** | `1.11.13` | Опциональный растровый снимок DOM/SVG | [npm: html-to-image](https://www.npmjs.com/package/html-to-image) |

### 2.2 Backend и инструменты качества Python

| Пакет / Инструмент | Актуальная стабильная версия (на 27.11.2026) | Минимальные требования для Python 3.12 & 3.13 | Подтверждённый источник |
|---|---|---|---|
| **Python** | Docker: `3.12`; локально: `3.13.7` | `requires-python = ">=3.12,<3.14"` | [MASTER_SPEC_FOR_AGENTS.md](file:///Users/therealkefir/processFactory/MASTER_SPEC_FOR_AGENTS.md) |
| **FastAPI** | `0.165.0` | `>=0.115.0` (Pydantic v2 only, `pydantic.v1` удалён) | [fastapi.tiangolo.com](https://fastapi.tiangolo.com/), [PyPI](https://pypi.org/project/fastapi/) |
| **Pydantic** / `pydantic-settings` | `2.14.4` (`pydantic-core` `2.50.5`) / `2.16.3` | `pydantic>=2.8.0` для Python 3.13 | [docs.pydantic.dev](https://docs.pydantic.dev/), [PyPI](https://pypi.org/project/pydantic/) |
| **SQLAlchemy** | `2.0.58` (ветка 2.0) / `2.1.9` (ветка 2.1) | `>=2.0.31` для Python 3.13 | [docs.sqlalchemy.org](https://docs.sqlalchemy.org/), [PyPI](https://pypi.org/project/SQLAlchemy/) |
| **`psycopg[binary,pool]`** | `3.3.9` (`psycopg-c` `3.3.9`) | `>=3.1.18` для Python 3.13 | [psycopg.org](https://www.psycopg.org/psycopg3/docs/), [PyPI](https://pypi.org/project/psycopg/) |
| **Alembic** | `1.20.1` | Совместим с SQLAlchemy 2.0 async | [alembic.sqlalchemy.org](https://alembic.sqlalchemy.org/), [PyPI](https://pypi.org/project/alembic/) |
| **`argon2-cffi`** | `25.1.0` | `>=25.1.0` для Python 3.13 | [argon2-cffi.readthedocs.io](https://argon2-cffi.readthedocs.io/), [PyPI](https://pypi.org/project/argon2-cffi/) |
| **`PyJWT`** | `2.15.1` | Совместим с Python 3.12 / 3.13 | [pyjwt.readthedocs.io](https://pyjwt.readthedocs.io/), [PyPI](https://pypi.org/project/PyJWT/) |
| **`structlog`** | `26.1.0` | Совместим с Python 3.12 / 3.13 | [structlog.org](https://www.structlog.org/), [PyPI](https://pypi.org/project/structlog/) |
| **`pytest`** / **`pytest-asyncio`** | `9.2.0` / `1.5.0` | `pytest-asyncio >=1.0`: без `event_loop` фикстуры | [pytest-asyncio.readthedocs.io](https://pytest-asyncio.readthedocs.io/), [PyPI](https://pypi.org/project/pytest/) |
| **`httpx`** | `0.28.1` | `ASGITransport` обязателен (`app=` удалён) | [python-httpx.org](https://www.python-httpx.org/), [PyPI](https://pypi.org/project/httpx/) |
| **`ruff`** | `0.17.4` | `target-version = "py312"` | [docs.astral.sh/ruff](https://docs.astral.sh/ruff/), [PyPI](https://pypi.org/project/ruff/) |
| **`mypy`** | `2.4.1` | Без SQLAlchemy plugin; с `pydantic.mypy` | [docs.pydantic.dev](https://docs.pydantic.dev/), [PyPI](https://pypi.org/project/mypy/) |

---

## 3. Подтверждённые факты, API-нюансы и ограничения по слоям

### 3.1 Frontend

#### React 18 vs React 19
- **Факты:**
  - React `19.3.1` — актуальная стабильная линия. В React 19 добавлены Actions, `useActionState`, `useOptimistic`, передача `ref` обычным пропом (без `forwardRef`).
  - **Breaking changes React 19 в TypeScript:** `useRef<T>()` без аргумента теперь ошибка типизации — требуется явный начальный аргумент (`useRef<HTMLDivElement | null>(null)`); `react-dom/test-utils` удалён (`act` импортируется из `react`); требуется современный JSX-трансформ.
  - `@vitejs/plugin-react` `6.3.0` поддерживает и React 18, и React 19; `@testing-library/react` `16.3.3` поддерживает React 19.
- **Вывод и риск:** Проект пишется с нуля на чистом CSS без сторонних UI-китов с устаревшими `peerDependencies`, поэтому **React 19 (`^19.3`) полностью совместим** со стеком. Если в дальнейшем понадобится библиотека с `peerDependencies: "react": "^18"`, придётся либо использовать `overrides`, либо оставаться на React `18.3`.

#### Vite 8, TypeScript 7 и Node `v25.8.2`
- **Факты:**
  - **Vite 8 (`8.3.8`)** объединяет dev и prod сборку на базе **Rolldown** и **Oxc** (вместо связки esbuild + Rollup) и требует **Node.js `20.19+` или `22.12+`** (для нативного `require(esm)`).
  - **TypeScript `7.0.2`** — нативный Go-компилятор (*Corsa*, релиз 08.07.2026), ускоряющий `tsc --noEmit` в 8–12 раз, но превращающий устаревшие опции TS 6.0 (`baseUrl`, `outFile`, `target: es5`, `moduleResolution: node10`) в жёсткие ошибки и удаливший legacy JS compiler API (`import * as ts from "typescript"`).
  - **Локальный Node `v25.8.2`:** нечётный «Current» релиз с экспериментальным глобальным `localStorage`. В связке с Vitest/JSDOM вызывает конфликты Web Storage (требуется `NODE_OPTIONS='--no-experimental-webstorage'`), а в режиме Vitest browser + Playwright фиксировались зависания/конфликты модулей.
- **Риски (требует проверки в Волне 1):**
  - При использовании `typescript@^7.0` необходимо при инициализации `frontend/` убедиться, что выбранный линтер (если используется `typescript-eslint` или `oxlint`) не требует старого JS API TypeScript (в противном случае использовать `typescript@~6.0` или `@typescript/typescript6`).
  - **Node 25 локально vs Docker:** нельзя допускать `FROM node:25` в `frontend/Dockerfile`; использовать LTS `node:22-alpine` или `node:24-alpine`.

#### `vite-plugin-pwa` (`2.0.0`) и офлайн-стратегия для `/api/*`
- **Факты:**
  - `vite-plugin-pwa` `2.0.0` поддерживает Vite `^3.1.0 .. ^8.0.0` и использует **Workbox v7** (`workbox-build`, `workbox-window`).
  - Стратегия `generateSW` по умолчанию выставляет `navigateFallback: "index.html"` и `maximumFileSizeToCacheInBytes: 2 MiB` (бандлы больше 2 МБ приводят к ошибке сборки).
  - Чтобы SPA fallback не перехватывал API-запросы, обязательно задаётся `workbox.navigateFallbackDenylist: [/^\/api\//]`.
  - Для API-маршрутов (`urlPattern: /^\/api\/.*/i`) используется `handler: 'NetworkOnly'`, чтобы браузер не отдавал устаревшие API-ответы из SW-кэша.
- **Ограничение относительно `MASTER_SPEC_FOR_AGENTS.md` (§6.0):**
  - Хотя Workbox предлагает опцию `backgroundSync` для `NetworkOnly`, **её нельзя включать для мутаций проектов/листов**, потому что спецификация запрещает слепой Last Write Wins и требует клиентский IndexedDB outbox с `localRevision`, ожидаемым `serverVersion` и UI-разрешением конфликта `409`. При `NetworkOnly` `fetch` офлайн честно падает с network error, а `frontend/src/api/client.ts` перехватывает ошибку и сохраняет состояние в IndexedDB outbox.

#### IndexedDB: `idb` (`8.0.4`) vs нативный API
- **Факты:**
  - Нативный IndexedDB использует событийную модель (`IDBRequest.onsuccess`/`onerror`), громоздкую для транзакционного outbox.
  - `idb` `8.0.4` — минималистичная Promise/async-iterator обёртка с встроенной строгой типизацией схемы (`DBSchema`, `openDB<MyDB>`).
- **Рекомендация:** Использовать **`idb@^8.0.4`** с атомарными readwrite-транзакциями (`db.transaction(['projects', 'outbox'], 'readwrite')`) для синхронной записи локального состояния и очереди синхронизации.
- **Пробел (требует проверки):** Политика вытеснения хранилища браузера в Safari/macOS (без `navigator.storage.persist()` или до установки PWA) — нужно учитывать при тестировании офлайн-приёмки `T24`.

#### `vitest` (`5.1.2`), `fast-check` (`4.11.0`), `@playwright/test` (`1.65.1`)
- **Факты:**
  - `vitest` `5.1.2` требует **Node `>=22.12.0`** и **Vite `>=6.4.0`** (теперь peerDependency).
  - `@fast-check/vitest` предоставляет `test.prop([...])` с нативной интеграцией таймаутов и shrinking (альтернатива — стандартный `fc.assert(fc.property(...))`).
  - `@playwright/test` `1.65.1` требует **Node `22.x / 24.x / 26.x`**; официальные Docker-образы Playwright переведены на Node 26 и требуют явного пина версии образа и дистрибутива (`-noble` / `-jammy`, тег `:latest` не публикуется).
  - **PWA offline в Playwright:** Service Worker надёжно регистрируется и переживает перезагрузку только при использовании `chromium.launchPersistentContext(...)`, ожидании `context.waitForEvent('serviceworker')` и проверке `navigator.serviceWorker.controller !== null` до вызова `context.setOffline(true)`.

#### PDF-экспорт: `@media print` vs `jspdf` / `html-to-image`
- **Факты:**
  - **`@media print` (`window.print()`):** создаёт настоящий векторный PDF средствами браузера — чёткий выделяемый/поисковый текст, полная поддержка кириллицы системными/загруженными шрифтами, нативные разрывы страниц (`@page`, `break-inside: avoid`), малый вес файла, нулевой размер JS-бандла. Минус: требует диалога печати браузера («Сохранить как PDF»).
  - **`jspdf` (`4.2.1`) + `html-to-image` (`1.11.13`):** стандартные шрифты `jsPDF` (Helvetica/Times/Courier) **не содержат кириллицу** (дают `???` или пустоту без ручного внедрения TTF/Base64 в VFS через `addFileToVFS`/`addFont`). `html-to-image` растеризует DOM и SVG в bitmap: теряется выделение текста, сложные SVG/шрифты ломаются при встраивании стилей или блокируются CORS при загрузке внешних шрифтов (шрифты должны быть self-hosted на том же origin).
- **Рекомендация:** Сделать **`window.print()` + `@media print`** основным механизмом PDF-экспорта (включая A4 landscape для схемы и таблиц отчёта). `html-to-image` / `jspdf` использовать только при явной необходимости одно-кликового скачивания PNG/PDF, с локальными self-hosted кириллическими шрифтами.

---

### 3.2 Backend

#### Python `3.12` (Docker) vs `3.13.7` (локально), FastAPI, Pydantic v2
- **Факты:**
  - `FastAPI` (`0.165.0`) использует `@asynccontextmanager` `lifespan` и полностью отказался от legacy-слоя `pydantic.v1`.
  - `Pydantic` (`2.14.4`, `>=2.8` для Python 3.13): в `BaseModel` по умолчанию `extra='ignore'`, поэтому для всех write-схем REST API (§6.1) нужно явно задавать `model_config = ConfigDict(extra="forbid")`.
  - В `pydantic-settings` (`2.16.3`) `BaseSettings` **по умолчанию имеет `extra='forbid'`**: неизвестные системные переменные окружения игнорируются, но **лишние ключи в `.env`-файле вызывают `ValidationError` (`extra_forbidden`)**. Если `.env` содержит переменные для Docker/Postgres/Frontend (`POSTGRES_PASSWORD`, `VITE_*`), на бэкенде для `Settings` нужно либо явно указать `extra="ignore"` в `SettingsConfigDict`, либо разделять `.env`-файлы.

#### SQLAlchemy 2.0 async + `psycopg[binary,pool]` (`3.3.9`)
- **Факты:**
  - Официальный диалект для Psycopg 3 async в SQLAlchemy 2.0: `postgresql+psycopg://...` (строка `postgresql://` без `+psycopg` пытается использовать `psycopg2`, который устарел и плохо дружит с Python 3.13).
  - **Пулинг:** `create_async_engine("postgresql+psycopg://...")` по умолчанию создаёт собственный **`AsyncAdaptedQueuePool`** (с `pool_size`, `max_overflow`, `pool_pre_ping=True`). Пакет `psycopg_pool.AsyncConnectionPool` напрямую SQLAlchemy не используется (для его подключения потребовались бы нестандартные creator-хуки). Наличие экстра `pool` в `psycopg[binary,pool]` безопасно, но фактически достаточно `psycopg[binary]`, если пулом управляет SQLAlchemy (или `poolclass=NullPool` в CLI-миграциях/serverless).
  - **Обязательно для async ORM:** в `async_sessionmaker` необходимо выставить **`expire_on_commit=False`**, иначе обращение к атрибутам ORM-объекта после `commit()` вызовет неявный синхронный lazy-load и упадёт в `asyncio` (`MissingGreenlet` / IO error).
  - **Docker-база (`slim` vs `alpine`):** хотя `psycopg[binary]` публикует `musllinux`-колёса для Alpine (требует свежего `pip`), на `python:3.12-slim` (Debian/glibc) все `manylinux`-колёса (`psycopg[binary]`, `argon2-cffi`, `pydantic-core`) ставятся детерминированно без риска компиляции на целевой машине.
  - **Выбор ветки SQLAlchemy:** в PyPI присутствуют `2.0.58` (ветка 2.0) и `2.1.9` (ветка 2.1). Так как в спецификации зафиксирован **SQLAlchemy 2.0**, рекомендуется ограничить `sqlalchemy>=2.0.31,<2.1` (или осознанно согласовать 2.1 отдельным ADR).

#### Alembic async template + PostgreSQL `pg_advisory_lock` при старте `lifespan`
- **Факты:**
  - Стандартный `alembic init -t async` генерирует `env.py`, вызывающий `asyncio.run(run_async_migrations())`.
  - **Критическая ошибка при программном запуске:** вызов `command.upgrade(cfg, "head")` напрямую внутри FastAPI `lifespan` приведёт к вызову `asyncio.run()` внутри уже работающего event loop → `RuntimeError`.
  - **Официальное решение (Alembic Cookbook):** в `lifespan` открыть соединение через `async_engine.begin()`, передать его через `cfg.attributes["connection"] = connection` и вызвать `await connection.run_sync(command.upgrade, cfg, "head")`. В `env.py` проверять `connectable = config.attributes.get("connection", None)`: если `None` (CLI-запуск), выполнять `asyncio.run(run_async_migrations())`, иначе сразу `do_run_migrations(connectable)`.
  - **Advisory lock:** внутри блока миграций/seed использовать `SELECT pg_advisory_xact_lock(<stable_int64>)` (автоматически освобождается при commit/rollback) или сессионный `pg_advisory_lock` + `try/finally: pg_advisory_unlock` на выделенном соединении без внешнего PgBouncer в transaction mode. При объединении миграций и идемпотентного `seed` под одной блокировкой гарантируется отсутствие race conditions при одновременном старте нескольких воркеров/реплик.

#### `argon2-cffi` (`25.1.0`), `PyJWT` (`2.15.1`), `structlog` (`26.1.0`)
- **`argon2-cffi`:** `PasswordHasher()` по умолчанию использует **Argon2id (`Type.ID`)** с параметрами `time_cost=3`, `memory_cost=65536` (64 MiB), `parallelism=4`, `hash_len=32`, `salt_len=16` (RFC 9106 low-memory profile). При логине проверять пароль в `try/except VerifyMismatchError` и вызывать `ph.check_needs_rehash(hash)` для бесшовного обновления параметров.
  - *Риск:* 64 MiB RAM на каждый хеш/проверку в потоках (`asyncio.to_thread`) — без rate limiting на `/api/auth/login` и `/api/auth/register` злоумышленник может вызвать OOM/CPU starvation.
- **`PyJWT`:**
  - В `jwt.decode()` **всегда** передавать явный список `algorithms=["HS256"]` (защита от algorithm confusion CVE-2022-29217).
  - Ловить `jwt.ExpiredSignatureError` и базовый `jwt.InvalidTokenError`.
  - **Не переиспользовать общий глобальный словарь `options`** между вызовами `jwt.decode()` (зафиксирована мутация `options` внутри PyJWT).
  - Ограничение HS256: использовать секрет длиной не менее 32 байт из env; хранить `sub`, `exp`, `iat`, `type` (`access`/`refresh`).
- **`structlog`:**
  - Для единого JSON-вывода FastAPI и Uvicorn использовать связку `structlog.contextvars.merge_contextvars` + `structlog.stdlib.ProcessorFormatter` + `structlog.processors.JSONRenderer()`, отключая дублирующие хендлеры у `uvicorn`, `uvicorn.access`, `uvicorn.error` (`propagate = True`).
  - Для строгого соблюдения 152-ФЗ (§0.7) добавить собственный процессор фильтрации/маскирования запрещённых ключей (`password`, `token`, `authorization`, `fio`, `full_name`, `email`, `phone`) и не логировать тела запросов авторизации.

#### `pytest` (`9.2.0`), `pytest-asyncio` (`1.5.0`), `httpx` (`0.28.1`), `ruff` (`0.17.4`), `mypy` (`2.4.1`)
- **`httpx` (`0.28.1`):** конструктор `AsyncClient(app=app)` удалён. Правильный синтаксис:
  ```python
  async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
      ...
  ```
  **Важно:** `ASGITransport` **не вызывает `lifespan` FastAPI**. Если тестам нужны ресурсы, инициализируемые в `lifespan` (`app.state`), требуется `asgi-lifespan` (`LifespanManager(app)`) или явные фикстуры инициализации БД/сессий.
- **`pytest-asyncio` (`1.5.0`):** переопределение фикстуры `event_loop` удалено (ошибка/deprecation). Нужно задать в `pyproject.toml`:
  ```toml
  [tool.pytest.ini_options]
  asyncio_mode = "auto"
  asyncio_default_fixture_loop_scope = "function"
  ```
  При `session`-scoped async-фикстурах (например, движок БД) обязательно указывать `loop_scope="session"` и `asyncio_default_fixture_loop_scope = "session"` (или создавать engine на function scope / `NullPool`).
- **`mypy` (`2.4.1`):** SQLAlchemy 2.0 (`DeclarativeBase`, `Mapped`, `mapped_column`) полностью типизируется по PEP 484 **без плагина** (старый `sqlalchemy.ext.mypy.plugin` устарел). Для Pydantic v2 рекомендуется подключить `plugins = ["pydantic.mypy"]` и `init_forbid_extra = true`.
- **`ruff` (`0.17.4`):** задать `target-version = "py312"`, чтобы исключить использование фич Python 3.13 на локальной машине разработчика (`3.13.7`), несовместимых с Docker-образом Python 3.12.

---

### 3.3 Инфраструктура (Docker Compose, Postgres 17, Nginx)

#### `postgres:17-alpine` Healthcheck
- **Факт:** Во время первого запуска контейнера entrypoint `postgres` поднимает **временный сервер только на Unix-сокете** для выполнения `initdb` и `/docker-entrypoint-initdb.d`. Вызов `pg_isready` без `-h localhost` проверяет сокет и возвращает `0` (healthy) раньше времени, из-за чего сервис `api` с `depends_on: condition: service_healthy` получает `Connection refused` по TCP.
- **Проверенный формат healthcheck:**
  ```yaml
  healthcheck:
    test: ["CMD-SHELL", "pg_isready -h localhost -U $${POSTGRES_USER} -d $${POSTGRES_DB}"]
    interval: 5s
    timeout: 5s
    retries: 10
    start_period: 30s
  ```

#### Nginx SPA + `/api/` Proxy + PWA Cache Control
- **Факты (официальная документация Nginx и `vite-plugin-pwa`):**
  1. **Тонкость `proxy_pass` со слэшем:**
     - `location /api/ { proxy_pass http://api:8000; }` (без `/` в конце) → запрос `/api/auth/login` уходит в FastAPI как `/api/auth/login` (**правильно** для роутеров с префиксом `/api`).
     - `location /api/ { proxy_pass http://api:8000/; }` (со `/` в конце) → Nginx **удаляет** `/api/` и отправляет `/auth/login` → 404.
  2. **Заголовки проксирования:** `Host $host`, `X-Real-IP $remote_addr`, `X-Forwarded-For $proxy_add_x_forwarded_for`, `X-Forwarded-Proto $scheme`, `proxy_http_version 1.1`.
  3. **Кэширование PWA и статики:**
     - `sw.js`, `registerSW.js`, `manifest.webmanifest`, `index.html` → `Cache-Control "no-cache, no-store, must-revalidate"` и `expires 0`.
     - Добавить MIME-тип: `types { application/manifest+json webmanifest; }` (в дополнение к `include /etc/nginx/mime.types;`, чтобы манифест не отдавался как `application/octet-stream`).
     - `/assets/` и `/workbox-*.js` → `Cache-Control "public, max-age=31536000, immutable"`.
     - SPA fallback → `location / { try_files $uri $uri/ /index.html; ... }`.

---

## 4. Области, требующие проверки при реализации (пробелы)

1. **Совместимость TypeScript `7.0.2` (Go-компилятор) со всеми dev-зависимостями фронтенда** (ESLint/плагинами, `vitest`, `vite-plugin-pwa`): на момент анализа не запускалась реальная установка `npm install` в workspace; необходимо проверить при скаффолдинге Волны 1 (при проблемах с плагинами — зафиксировать `typescript@~6.0`).
2. **Alembic `run_sync(command.upgrade)` + `psycopg` async driver при программном `pg_advisory_lock` внутри транзакции:** поведение `env.py` с `connection.run_sync` и явным `pg_advisory_xact_lock` нужно проверить интеграционным smoke-тестом двух параллельных стартов контейнера/скрипта.
3. **Поведение офлайн PWA и IndexedDB квот в Safari / macOS** при тестировании без HTTPS (на `http://localhost` Service Worker работает как secure context, но на произвольном LAN IP без HTTPS браузеры блокируют регистрацию SW — важно для демонстрации на компьютере защиты, где доступ должен идти через `http://localhost:<port>`).

---

## 5. Рекомендации для Architecture & DevOps (Волна 1)

1. **Для Software Architect (ADR):**
   - Зафиксировать версии в ADR: React `19.3.x`, Vite `8.3.x`, `vite-plugin-pwa` `2.0.x`, `idb` `8.0.x`, Vitest `5.1.x`, `fast-check` `4.11.x`, Playwright `1.65.x`; Backend: Python `3.12`, FastAPI `>=0.165`, Pydantic `>=2.14`, SQLAlchemy `>=2.0.31,<2.1`, `psycopg[binary]>=3.3`, Alembic `>=1.20`.
   - Зафиксировать в ADR: пулом соединений управляет SQLAlchemy `AsyncAdaptedQueuePool` (не `psycopg_pool`), в `async_sessionmaker` обязательно `expire_on_commit=False`.
   - Зафиксировать архитектуру Alembic `env.py` с поддержкой `config.attributes["connection"]` и `pg_advisory_xact_lock` для безопасного авто-апгрейда и seed в `lifespan`.
   - Зафиксировать стратегию PWA: `NetworkOnly` + `navigateFallbackDenylist: [/^\/api\//]` без Workbox `backgroundSync`, чтобы все офлайн-изменения шли через IndexedDB outbox и OCC (`409 Conflict`).
   - Зафиксировать PDF-экспорт: основной путь — `@media print` (`window.print()`) с печатным CSS.
2. **Для DevOps Engineer:**
   - В `frontend/Dockerfile` использовать LTS-образ **`node:22-alpine`** (или `node:24-alpine`), а не Node 25; в `backend/Dockerfile` — **`python:3.12-slim`** (избегая лишней компиляции на musl).
   - В `docker-compose.yml` использовать `pg_isready -h localhost -U $${POSTGRES_USER} -d $${POSTGRES_DB}` и `start_period: 30s`.
   - В `frontend/nginx.conf` проверить отсутствие завершающего `/` в `proxy_pass http://api:8000;`, добавить `application/manifest+json webmanifest;`, `no-cache` для `sw.js`/`registerSW.js`/`manifest.webmanifest`/`index.html` и `immutable` для `/assets/` и `/workbox-*`.
   - В `backend/pyproject.toml` прописать `requires-python = ">=3.12,<3.14"`, `[tool.ruff] target-version = "py312"`, `[tool.mypy] plugins = ["pydantic.mypy"]`, `[tool.pydantic-mypy] init_forbid_extra = true`, и `[tool.pytest.ini_options]` с `asyncio_mode = "auto"` и `asyncio_default_fixture_loop_scope`.
3. **Для Backend / Frontend / QA:**
   - Backend `Settings` явно настроить с `extra="ignore"` в `SettingsConfigDict`, если в корневом `.env` лежат переменные других сервисов, а на API-схемах запросов ставить `ConfigDict(extra="forbid")`.
   - В backend-тестах использовать `AsyncClient(transport=ASGITransport(app=app), base_url="http://test")` (и `asgi-lifespan` при необходимости lifespan) без кастомной фикстуры `event_loop`.
   - В E2E-тестах офлайн PWA (`T24`) использовать `chromium.launchPersistentContext`, дожидаться активного `navigator.serviceWorker.controller` и затем вызывать `context.setOffline(true)`.
