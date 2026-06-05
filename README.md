# code-error-hunter

Скилл для OpenCode: итеративный LLM-driven обзор Python-репозиториев с акцентом на потенциальные ошибки и непрофессиональные паттерны в архитектуре и коде.

## Что делает скилл

Пайплайн делится на 4 этапа и запускается через один slash-command:

`mapper` -> `planner` -> `searcher` (fan-out параллельно) -> `triage`

Базовый принцип:
- детерминированные инструменты владеют JSON-артефактами;
- LLM-субагенты пишут только человекочитаемые markdown-результаты.

## Структура проекта

```
.opencode/
├── skills/code-error-hunter/
│   ├── SKILL.md                        # entry-point, primary loads via skill tool
│   ├── planner.config.json             # tunable: thresholds, priority weights, pattern rules
│   ├── triage.config.json              # tunable: severity mapping, dedup keys, cluster rules, scoring
│   └── patterns/
│       └── python-pitfalls.md          # единый словарь смрадов: 8 OO smells (Lanza/Marinescu) + 24 Python pitfalls
├── commands/
│   └── code-error-hunter.md            # /code-error-hunter slash-command: end-to-end orchestrator with one cap question
├── agent/
│   ├── mapper.md                       # read-only subagent: graph + signals + map
│   ├── planner.md                      # read-only subagent: turns mapper output into tasks
│   ├── searcher.md                     # read-only subagent: one task → one findings/<task_id>.json
│   └── triage.md                       # read-only subagent: aggregates findings into report.md
├── tool/
│   ├── notebook.ts                     # write-confined-to-runs/ tool
│   ├── build_graph.ts                  # grimp wrapper, writes module_graph.json (schema v3)
│   ├── collect_signals.ts              # radon wrapper, writes raw_signals.json
│   ├── plan_tasks.ts                   # deterministic planner; writes tasks.json + plan.md
│   ├── triage_findings.ts              # deterministic triage; writes triage_draft.json + triage_rejected.md
│   ├── lib/
│   │   ├── root.ts                     # shared project-root + venv helpers
│   │   ├── planner.ts                  # pure planner core (testable without IO)
│   │   └── triage.ts                   # pure triage core (parsing, dedup, scoring)
│   └── scripts/
│       ├── build_python_graph.py       # grimp + networkx + AST exports + roles + SCC + transitive degrees
│       ├── collect_signals.py          # radon raw + cc + mi
│       ├── smoke_planner.ts            # local driver: run planner without OpenCode
│       └── smoke_triage.ts             # local driver: run triage without OpenCode
├── .venv/                              # isolated Python (grimp + networkx + radon)
└── runs/                               # generated; one folder per invocation

playground/                             # polygon projects for testing (e.g. flask)
```

## Запуск

Рекомендуемая точка входа (полный обзор):

```text
/code-error-hunter analyze playground/flask
```

Команда задает один интерактивный вопрос о cap на число searcher-задач:

- `all` — запустить все;
- `top 10` — дефолтный безопасный cap;
- `top N` — пользовательский cap.

Без вопроса (неинтерактивный запуск):

```text
/code-error-hunter analyze playground/flask, no limit
/code-error-hunter analyze playground/flask, top 10
/code-error-hunter analyze big-monorepo, top 50
```

Покомпонентный запуск:

```text
@mapper analyze <path>, package name <pkg>
@planner
@searcher task_id: <ID>
@triage
```

## Этапы и промежуточные результаты

### 1) `mapper` (структура проекта)

Что делает:
- строит граф зависимостей модулей через `grimp + networkx`;
- считает сырьевые сигналы через `radon`;
- рендерит обзорную карту проекта.

Что появляется в run-папке:
- `module_graph.json`
- `raw_signals.json`
- `project_map.md`

Зачем это нужно дальше:
- `planner` берет метрики, связи, роли модулей и формирует задачи;
- `searcher` использует карту и сигналы как контекст.

### 2) `planner` (планирование задач + brief'ы)

Что делает:
- читает только mapper-артефакты;
- режет проект на задачи: `module` (анализ внутри модуля) и `boundary` (проверка границ/связности между модулями);
- для каждой задачи готовит `briefs/<task_id>.json` — структурный grep-baseline (mutable defaults, bare except, wildcard imports, длинные сигнатуры и т.п.) плюс семантические подсказки на основе `project_map.md` и `raw_signals.json`;
- сам ничего не «решает» по smell'ам — только подсвечивает места внимания.

Что появляется:
- `tasks.json` — метаданные и список файлов на задачу;
- `plan.md` — человекочитаемое summary;
- `briefs/<task_id>.json` — структурные подсказки и семантические pointers per task.

### 3) `searcher` (понимающий исследователь)

Что делает:
- один subagent на один `task_id`;
- сначала строит рабочую модель модуля (interpretation memo) — что код пытается делать;
- использует `briefs/<task_id>.json` как стартовую точку, но не ограничивается им;
- сверяется со словарём смрадов `patterns/python-pitfalls.md` (рекомендательно, не как чек-лист);
- формирует и проверяет гипотезы; находки могут быть в открытой категории (`category` — свободная строка), не только из словаря;
- пишет один JSON: `findings/<task_id>.json`.

Что появляется:
- `findings/<task_id>.json` со структурой: `interpretation`, `hypotheses_considered[]`, `findings[]` (каждый с `evidence`, `consequence`, `severity_initial`, `confidence`, опциональным `smell_hint`).

Важно:
- searcher работает в open-vocabulary режиме — словарь это референс, а не закрытая таксономия;
- cross-module агрегация выполняется только в `triage`.

### 4) `triage` (агрегация и ранжирование)

Что делает:
- детерминированно парсит все `findings/*.json`;
- exact/fuzzy дедупликация по `(category, module, line_range)`;
- кросс-модульные кластеры (одна категория, повторяющаяся в нескольких модулях, продвигается в архитектурную находку);
- пересчёт severity: `searcher_severity_initial` × `blast_multiplier` от `transitive_in_degree` модуля.

Что появляется:
- `triage_draft.json`
- `triage_rejected.md`
- `report.md`

Финальный пользовательский результат:
- `report.md` — единый человекочитаемый отчёт по рискам с топ-N гипотез на проверку.

## Формат run-папки

Каждый запуск создает отдельную директорию:

`/.opencode/runs/task_<YYYYMMDD>_<HHMM>/`

Типичный набор артефактов:

- `module_graph.json`
- `raw_signals.json`
- `project_map.md`
- `tasks.json`
- `plan.md`
- `briefs/*.json`
- `findings/*.json`
- `triage_draft.json`
- `triage_rejected.md`
- `report.md`

## Словарь смрадов

Единый файл-референс: `.opencode/skills/code-error-hunter/patterns/python-pitfalls.md`. Две части:

**Часть A — OO smells (8 штук, Lanza & Marinescu 2006; Vavrová & Zaytsev 2017):**
- Long Method, Long Parameter List, Large Class, Data Class
- Feature Envy, Dispersed Coupling, Intensive Coupling, Refused Bequest

**Часть B — Python-specific pitfalls (24 штуки, источники: CPython docs, Hitchhiker's Guide to Python, Sweigart 2020):**
- mutable defaults, late-binding closures, mutation during iteration
- bare `except`, `assert` для production-валидации, `is` vs `==`
- type annotation lies, async pitfalls, exception in `__init__`
- `eval`/`exec`/`pickle`/`yaml.load`/`shell=True`, hardcoded secrets, weak randomness
- floating-point equality, wildcard imports, asymmetric dunder methods
- recursion без depth-control, quadratic patterns, unbounded `lru_cache` и т.д.

Словарь **рекомендательный**: searcher использует его как референс при формировании гипотез, но может репортить находки вне словаря под открытой категорией. Полный список и библиография — в самом файле.

## Подготовка окружения

Node/TypeScript:

```powershell
npm install
```

Python-зависимости (внутренний venv скилла):

```powershell
py -3.11 -m venv .opencode\.venv
.opencode\.venv\Scripts\python.exe -m pip install grimp networkx radon
```

Проверка:

```powershell
.opencode\.venv\Scripts\python.exe -c "import grimp, networkx, radon; print(grimp.__version__, networkx.__version__, radon.__version__)"
```
