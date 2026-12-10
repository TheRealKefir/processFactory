# Перенос локального стенда в Docker — 10.12.2026

Docker Desktop 4.102.0 установлен для текущего пользователя Windows с WSL 2.
Проверены Docker Engine 29.10.1 (Linux) и Docker Compose 5.8.1.

## Развёртывание

- Compose-проект: `processfactory`.
- Контейнеры: `db` (PostgreSQL 17), `api` (FastAPI), `web` (Nginx и собранная PWA).
- Приложение: http://localhost:3000; Swagger: http://localhost:3000/api/docs.
- Постоянный том БД: `processfactory_pgdata`.
- Настройки подключения и существующие настройки входа сохранены в локальном `.env`.
- Запуск: `start-docker.cmd`; остановка с сохранением тома: `stop-docker.cmd`.

## Данные

До переноса создан логический backup PostgreSQL 17:
`.runtime/docker-migration/processFactory-before-docker.dump` и его SHA-256.
Backup восстановлен в предварительно проверенную пустую контейнерную БД.
До и после переноса: 2 команды, 5 пользователей, 0 проектов, 0 прогонов.
Исходный Windows-кластер сохранён, запущенный для backup PostgreSQL штатно остановлен.
Гостевые проекты IndexedDB хранятся в браузере и в перенос серверной БД не входят.

## Фактические проверки

- Официальный установщик Docker: действительная подпись Docker Inc; установка exit 0.
- `docker compose config --quiet`: PASS.
- Сборка обоих образов из текущих исходников, включая `npm ci`, TypeScript и PWA: PASS.
- Все три контейнера: healthy.
- `scripts/smoke_stack.py` через Nginx: PASS для SPA, immutable assets, API/БД,
  границы авторизации, Swagger, манифеста и service worker.
- Запросы с Windows: HTTP 200, readiness сообщает `db=connected`.
- Вход существующей учётной записью после восстановления: PASS.
- Создание и изменение временного проекта schema 3: PASS.
- Полная остановка и повторный запуск через новые PowerShell-скрипты: PASS.
- JSON проекта до и после остановки/запуска полностью совпал: PASS.
- Временный проверочный проект удалён, проверочная сессия завершена.

Изменения исходников приложения в этот перенос не входят. Среды Python/Node и
локальные runtime-каталоги исключены из Docker build context и Git.
