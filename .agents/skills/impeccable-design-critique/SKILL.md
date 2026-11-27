---
name: impeccable-design-critique
description: Adapted pure-Markdown UI/UX critique, typography craft, Nielsen 10-heuristic scoring, cognitive-load auditing, and anti-AI-slop quality floor from pbakaus/impeccable. Use when critiquing visual concepts, auditing rendered interfaces, reviewing UX heuristics, or refining typography.
license: Apache-2.0
---

# Impeccable Design Critique & Craft

> Adapted for Google Antigravity from pure-Markdown craft guides in `pbakaus/impeccable` (Apache-2.0, without external CLI binaries or hooks).

## Назначение
Строгая количественная и эвристическая оценка UI/UX: проверка специфичности дизайна, когнитивной нагрузки, 10 эвристик Нильсена (шкала 0–4), типографического мастерства и отказ от шаблонных AI-паттернов.

## Когда применять
- Независимый UX/UI аудит концепций и готовых экранов (`ux-designer`, `ui-designer`).
- Оценка когнитивной нагрузки (правило `<=4` элементов рабочей памяти) и прогон через 5 пользовательских персон.
- Глубокая проверка типографики (оптическое выравнивание, длина строки 45–75ch, `text-wrap`, `tabular-nums`, компенсация тёмной темы).

## Справочные руководства (подгружать по задаче)
- [references/craft-floor.md](references/craft-floor.md) — базовый порог качества и список запрещённых шаблонных приёмов (ghost cards, eyebrow-метки, случайные градиенты, декоративный моноширинный текст).
- [references/critique.md](references/critique.md) — методика комплексной критики, матрица серьёзности `P0–P3` и диапазоны итогового балла (`/40`).
- [references/critique-rubric.md](references/critique-rubric.md) — чеклист когнитивной нагрузки, подробная рубрика 10 эвристик Нильсена (0–4) и 5 персон (`Alex`, `Jordan`, `Sam`, `Riley`, `Casey`).
- [references/typeset.md](references/typeset.md) — детальная проверка типографики, переносов и оптического выравнивания.

## Рабочий процесс в Antigravity
1. Прочитайте нужный `references/*.md` файл через `read_file` в зависимости от задачи (критика UX, проверка порога качества, типографика).
2. Для живых веб-экранов используйте скриншоты, снятые встроенным `browser`-субагентом (через корневого агента / `workforce-orchestrator`), и анализируйте их через `read_file`.
3. Оценивайте дизайн-специфичность, когнитивную нагрузку и эвристики независимо, возвращая дефекты с приоритетом `P0–P3` и конкретным способом исправления.
