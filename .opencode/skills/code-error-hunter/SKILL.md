---
name: code-error-hunter
description: Iteratively maps a Python codebase, plans search tasks, runs read-only searchers in parallel, and produces a prioritized report of likely error locations and code smells. Use when the user asks to audit / review / find smells in an existing Python repo.
metadata:
  language: python
---

# Code Error Hunter

Read-only LLM-driven analyzer for medium-to-large Python codebases. Splits the work across subagents to stay within the LLM context window and combines a deterministic dependency graph with LLM-based reasoning. All artefacts are written under `.opencode/runs/<RUN_ID>/` via the custom `notebook` tool. Subagents are read-only; they cannot modify the analyzed codebase.

## Pipeline

| Stage | Driver | Output artefact |
|---|---|---|
| S0 | `/code-error-hunter` slash-command | (orchestration only — drives S1→S4 in the primary agent, asks the user one question between S2 and S3) |
| S1 | `mapper` subagent | `module_graph.json` (schema v3), `raw_signals.json`, `project_map.md` |
| S2 | `planner` subagent | `tasks.json`, `plan.md` |
| S3 | `searcher` subagent (×N parallel) | `findings/<task_id>.json` |
| S4 | `triage` subagent | `triage_draft.json`, `triage_rejected.md`, `report.md` |

## Task types

The planner emits two task types from the same set of artefacts:

- **`module`** — one per analyzed module; the searcher reads its files and looks for any smell or pitfall it can substantiate.
- **`boundary`** — one per SCC, heavy mutual pair, or heavy directed edge into a low-betweenness target; the searcher focuses on the cross-module contract.

## Smell dictionary

There is a single reference document at `patterns/python-pitfalls.md` with two parts:

- **Part A — OO smells (8):** `Long Method`, `Long Parameter List`, `Large Class`, `Data Class`, `Feature Envy`, `Dispersed Coupling`, `Intensive Coupling`, `Refused Bequest`. 
- **Part B — Python-specific pitfalls (24):** mutable defaults, late-binding closures, mutation during iteration, bare `except`, `assert` for production validation, `is` vs `==`, type annotation lies, async pitfalls, hardcoded secrets, weak randomness, etc.

The dictionary is **recommendatory**, not a closed taxonomy. The searcher uses it as a reference when forming hypotheses; if it finds something not listed, it must still report it under an open-vocabulary `category`.

## How to invoke

The recommended entry point is the slash-command, which runs the full pipeline in the primary agent:

```
/code-error-hunter analyze playground/flask
```

The package (`flask`) is auto-detected by listing the path for a lowercase folder containing `__init__.py`. The pipeline runs mapper → planner automatically, then asks **one question**:

```
How many searchers should I launch?
  • all        — one searcher per task
  • top 10     — default safety cap (boundaries always survive, then highest-priority modules)
  • top N      — custom cap
```

After your reply, searchers run in parallel and triage is invoked automatically. Final summary points to `report.md`.

To skip the question, pre-specify the cap inline:

```
/code-error-hunter analyze playground/flask, no limit       # every task, no question asked
/code-error-hunter analyze big-monorepo, top 50             # custom cap, no question asked
/code-error-hunter analyze playground/flask, top 10         # default cap, no question asked
```

Lower-level subagents are available for partial / repeat runs:

- `@mapper analyze <path>, package name <pkg>` — only S1 (graph + signals + map);
- `@planner` (after mapper) — only S2 (`tasks.json` + `plan.md` + `briefs/*.json`);
- `@searcher task_id: <ID>` — only S3 (one `findings/<task_id>.json`);
- `@triage` (after all searchers ran) — only S4 (`triage_draft.json` + `report.md`).

Use the lower-level entry points when iterating on a config or re-running a single stage; use the slash-command for full audits.

## Run artefact convention

Every invocation creates a fresh run folder named `task_<YYYYMMDD>_<HHMM>` under `.opencode/runs/`. The current run id is tracked in `.opencode/runs/.current`. Subagents call `notebook(action="init")` once at the start of their work to establish a run id, and `notebook(action="write", filename=..., content=...)` for every artefact. Deterministic artefacts (`module_graph.json`, `raw_signals.json`, `tasks.json`, `plan.md`, `briefs/*.json`, `triage_draft.json`, `triage_rejected.md`) are owned by their producing tools and `notebook` refuses to overwrite them — re-run the tool to refresh.
