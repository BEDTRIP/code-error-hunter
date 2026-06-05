# Plan — task_20260506_2332

_Rescored after planner-scout. Priority = base_priority × (1 + min(scout_boost, max_boost))._

## Top tasks (rescored)

| # | id | type | priority | base | boost | scout_obs | rank_change |
|---|---|---|---|---|---|---|---|
| 1 | `B-scc1` | boundary | 1.4062 | 0.7401 | +0.9000 | 4 | — |
| 2 | `T-flask.app` | module | 1.1643 | 0.6128 | +0.9000 | 4 | — |
| 3 | `T-flask.cli` | module | 1.1074 | 0.5537 | +1.0000 | 4 | 3→2 |
| 4 | `B-pair-flask.app_flask.signals` | boundary | 0.7315 | 0.5852 | +0.2500 | 2 | 2→3 |
| 5 | `T-flask.wrappers` | module | 0.5810 | 0.3631 | +0.6000 | 3 | 5→4 |
| 6 | `T-flask.globals` | module | 0.5636 | 0.4175 | +0.3500 | 3 | 4→5 |
| 7 | `T-flask.helpers` | module | 0.5597 | 0.3498 | +0.6000 | 3 | 7→6 |
| 8 | `T-flask.ctx` | module | 0.4475 | 0.2797 | +0.6000 | 3 | 8→7 |
| 9 | `T-flask.debughelpers` | module | 0.4055 | 0.3526 | +0.1500 | 1 | 6→8 |
| 10 | `T-flask.sessions` | module | 0.3488 | 0.2584 | +0.3500 | 2 | — |
| 11 | `T-flask.testing` | module | 0.2965 | 0.2471 | +0.2000 | 1 | — |
| 12 | `B-pair-flask_flask.signals` | boundary | 0.2871 | 0.2127 | +0.3500 | 2 | 14→11 |
| 13 | `T-flask.views` | module | 0.2851 | 0.2376 | +0.2000 | 1 | 11→12 |
| 14 | `T-flask.config` | module | 0.2690 | 0.2339 | +0.1500 | 1 | 12→13 |
| 15 | `T-flask.json` | module | 0.2300 | 0.2300 | +0.0000 | 0 | 13→14 |

## Rank movement

- Total rank changes: **11** of 24
- Moved into top-10: _(none)_
- Moved out of top-10: _(none)_

## Scout hit distribution

| smell_hint | hits | weight |
|---|---|---|
| A7 | 10 | 0.2 |
| A4 | 5 | 0.15 |
| B11 | 4 | 0.3 |
| A5 | 2 | 0.2 |
| B23 | 2 | 0.2 |
| B7/B8 | 2 | 0.1 |
| A8 | 2 | 0.2 |
| A3 | 1 | 0.2 |
| graph | 1 | 0.1 |
| A1 | 1 | 0.2 |
| B14 | 1 | 0.5 |
| maintenance | 1 | 0.1 |
| B5 | 1 | 0.15 |
| B24 | 1 | 0.2 |

## All tasks

| # | id | priority | base | boost | scout_obs |
|---|---|---|---|---|---|
| 1 | `B-scc1` | 1.4062 | 0.7401 | +0.9000 | 4 |
| 2 | `T-flask.app` | 1.1643 | 0.6128 | +0.9000 | 4 |
| 3 | `T-flask.cli` | 1.1074 | 0.5537 | +1.0000 | 4 |
| 4 | `B-pair-flask.app_flask.signals` | 0.7315 | 0.5852 | +0.2500 | 2 |
| 5 | `T-flask.wrappers` | 0.5810 | 0.3631 | +0.6000 | 3 |
| 6 | `T-flask.globals` | 0.5636 | 0.4175 | +0.3500 | 3 |
| 7 | `T-flask.helpers` | 0.5597 | 0.3498 | +0.6000 | 3 |
| 8 | `T-flask.ctx` | 0.4475 | 0.2797 | +0.6000 | 3 |
| 9 | `T-flask.debughelpers` | 0.4055 | 0.3526 | +0.1500 | 1 |
| 10 | `T-flask.sessions` | 0.3488 | 0.2584 | +0.3500 | 2 |
| 11 | `T-flask.testing` | 0.2965 | 0.2471 | +0.2000 | 1 |
| 12 | `B-pair-flask_flask.signals` | 0.2871 | 0.2127 | +0.3500 | 2 |
| 13 | `T-flask.views` | 0.2851 | 0.2376 | +0.2000 | 1 |
| 14 | `T-flask.config` | 0.2690 | 0.2339 | +0.1500 | 1 |
| 15 | `T-flask.json` | 0.2300 | 0.2300 | +0.0000 | 0 |
| 16 | `T-flask.json.provider` | 0.2114 | 0.2114 | +0.0000 | 0 |
| 17 | `T-flask.templating` | 0.2062 | 0.2062 | +0.0000 | 0 |
| 18 | `T-flask.blueprints` | 0.1929 | 0.1929 | +0.0000 | 0 |
| 19 | `T-flask.json.tag` | 0.1923 | 0.1923 | +0.0000 | 0 |
| 20 | `T-flask.logging` | 0.1896 | 0.1896 | +0.0000 | 0 |
| 21 | `T-flask` | 0.1202 | 0.1202 | +0.0000 | 0 |
| 22 | `T-flask.typing` | 0.1164 | 0.1164 | +0.0000 | 0 |
| 23 | `T-flask.signals` | 0.1134 | 0.1134 | +0.0000 | 0 |
| 24 | `T-flask.__main__` | 0.0244 | 0.0244 | +0.0000 | 0 |
