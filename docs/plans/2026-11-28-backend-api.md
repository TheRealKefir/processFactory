# Backend/API — Task 5

Основа: замороженный `api-and-db.md`, ADR-0002/0003. Владение: backend/app,
backend/migrations, backend/tests, backend/alembic.ini и этот план. Другие потоки
пишут DES/frontend; их файлы не изменяются.

1. Написать регрессионные API-тесты auth, team isolation, OCC, div0 и acceptance;
   проверить RED до реализации. Использовать только PostgreSQL, не SQLite.
2. Реализовать десять таблиц, обратимую миграцию, async advisory-lock startup,
   идемпотентный seed без фиксированных production-паролей.
3. Добавить строгие DTO camelCase документов/snake_case REST, тонкие роутеры,
   сервисы и repository. Auth: Argon2id, JWT, hashed invites/refresh, rotation/reuse.
4. Проекты/sheets: атомарный OCC без записи losses; runs append-only; losses
   независимый OCC; acceptance по сохранённому run. Templates = {items:[]}.
5. Запустить ruff check ., mypy app, pytest -v; миграцию upgrade/downgrade и
   интеграционные тесты на изолированной реальной PostgreSQL при доступности.
   После финальной правки повторить проверки и передать независимому review.

Ограничения: встроенные шаблоны отложены; in-memory auth limiter соответствует
одному процессу ADR-0003 (несколько процессов потребуют общего хранилища).

## Уточнение DTO с клиентским потоком

`ProjectDetailResponse.losses` содержит непустой доменный массив `LossCase8D[]`
(camelCase, как ProjectDocument). Отдельные `/losses*` возвращают snake_case DTO
с вложенным `analysis` в camelCase. Согласовано с клиентским исполнителем и root;
проверяется import→project PUT→отдельный GET losses на непустой карточке.
`input_snapshot` прогона — полный `ProcessSheet`, совпадает с DraftRun.inputSnapshot.

## Проверка окружения

Временная настоящая PostgreSQL 18.6: `/tmp/pf-backend-pg`, localhost:55439;
`TEST_DATABASE_URL=postgresql+psycopg://therealkefir@127.0.0.1:55439/postgres`.
Каждый integration тест создаёт собственную случайную схему, применяет Alembic и
удаляет только свою схему. PostgreSQL17 отдельно не проверен. Sandbox требует
разрешённого localhost-доступа; SQLite и mock persistence не используются.
Для seed требуется явный `DEMO_SEED_PASSWORD` (только AUTH_MODE=demo), без него
готовые демо-учётные записи не создаются. Существующие команды/пароли не меняются.

## Передача QA/review (backend freeze)

После последней правки production-кода:
- `cd backend && .venv/bin/ruff check .` — exit 0, All checks passed.
- `cd backend && .venv/bin/mypy app` — exit 0, 39 modules, no issues.
- `cd backend && TEST_DATABASE_URL=postgresql+psycopg://therealkefir@127.0.0.1:55439/postgres .venv/bin/pytest -v`
  — exit 0, 22 passed, 3.37s, без warnings/skips.

Покрытие: настоящие DB/HTTP auth/invite/refresh/OCC/div0/acceptance/изоляция;
конкурентные project writes и invite use; непустые loss DTO; upgrade/downgrade;
повторный lifespan с advisory lock и идемпотентный seed; privacy/log/health boundaries.
Тестовые пароли — только искусственные фикстуры. Health negative-path использует
только fake недоступного DB execute; положительные persistence-сценарии реальны.

Ограничения для независимой приёмки: PostgreSQL17 отдельно не запускался; limiter
in-memory рассчитан на один API process согласно ADR; 8D replay с занятым UUID
возвращает разрешённый контрактом 409 без дубля; сервер сохраняет присланные
расчётные результаты и не пересчитывает DES на Python. Не проверена реальная
браузерная стыковка transport; frontend/run transport не входит в backend поток.
