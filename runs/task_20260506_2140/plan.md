# Plan — task_20260506_2140

_Rescored after planner-scout. Priority = base_priority × (1 + min(scout_boost, max_boost))._

## Top tasks (rescored)

| # | id | type | priority | base | boost | scout_obs | rank_change |
|---|---|---|---|---|---|---|---|
| 1 | `B-scc1` | boundary | 0.7401 | 0.7401 | +0.0000 | 0 | — |
| 2 | `T-flask.app` | module | 0.6128 | 0.6128 | +0.0000 | 0 | — |
| 3 | `B-pair-flask.app_flask.signals` | boundary | 0.5852 | 0.5852 | +0.0000 | 0 | — |
| 4 | `T-flask.cli` | module | 0.5537 | 0.5537 | +0.0000 | 0 | — |
| 5 | `T-flask.config` | module | 0.4678 | 0.2339 | +1.0000 | 3 | 12→4 |
| 6 | `T-flask.globals` | module | 0.4175 | 0.4175 | +0.0000 | 0 | 4→5 |
| 7 | `T-flask.wrappers` | module | 0.3631 | 0.3631 | +0.0000 | 0 | 5→6 |
| 8 | `T-flask.debughelpers` | module | 0.3526 | 0.3526 | +0.0000 | 0 | 6→7 |
| 9 | `T-flask.helpers` | module | 0.3498 | 0.3498 | +0.0000 | 0 | 7→8 |
| 10 | `T-flask.ctx` | module | 0.2797 | 0.2797 | +0.0000 | 0 | 8→9 |
| 11 | `T-flask.sessions` | module | 0.2584 | 0.2584 | +0.0000 | 0 | 9→10 |
| 12 | `T-flask.testing` | module | 0.2471 | 0.2471 | +0.0000 | 0 | 10→11 |
| 13 | `T-flask.views` | module | 0.2376 | 0.2376 | +0.0000 | 0 | 11→12 |
| 14 | `T-flask.json` | module | 0.2300 | 0.2300 | +0.0000 | 0 | — |
| 15 | `B-pair-flask_flask.signals` | boundary | 0.2127 | 0.2127 | +0.0000 | 0 | — |

## Rank movement

- Total rank changes: **9** of 24
- Moved into top-10: `T-flask.config`
- Moved out of top-10: `T-flask.sessions`

## Scout hit distribution

| smell_hint | hits | weight |
|---|---|---|
| B15 | 2 | 0.5 |
| B16 | 1 | 0.4 |

## All tasks

| # | id | priority | base | boost | scout_obs |
|---|---|---|---|---|---|
| 1 | `B-scc1` | 0.7401 | 0.7401 | +0.0000 | 0 |
| 2 | `T-flask.app` | 0.6128 | 0.6128 | +0.0000 | 0 |
| 3 | `B-pair-flask.app_flask.signals` | 0.5852 | 0.5852 | +0.0000 | 0 |
| 4 | `T-flask.cli` | 0.5537 | 0.5537 | +0.0000 | 0 |
| 5 | `T-flask.config` | 0.4678 | 0.2339 | +1.0000 | 3 |
| 6 | `T-flask.globals` | 0.4175 | 0.4175 | +0.0000 | 0 |
| 7 | `T-flask.wrappers` | 0.3631 | 0.3631 | +0.0000 | 0 |
| 8 | `T-flask.debughelpers` | 0.3526 | 0.3526 | +0.0000 | 0 |
| 9 | `T-flask.helpers` | 0.3498 | 0.3498 | +0.0000 | 0 |
| 10 | `T-flask.ctx` | 0.2797 | 0.2797 | +0.0000 | 0 |
| 11 | `T-flask.sessions` | 0.2584 | 0.2584 | +0.0000 | 0 |
| 12 | `T-flask.testing` | 0.2471 | 0.2471 | +0.0000 | 0 |
| 13 | `T-flask.views` | 0.2376 | 0.2376 | +0.0000 | 0 |
| 14 | `T-flask.json` | 0.2300 | 0.2300 | +0.0000 | 0 |
| 15 | `B-pair-flask_flask.signals` | 0.2127 | 0.2127 | +0.0000 | 0 |
| 16 | `T-flask.json.provider` | 0.2114 | 0.2114 | +0.0000 | 0 |
| 17 | `T-flask.templating` | 0.2062 | 0.2062 | +0.0000 | 0 |
| 18 | `T-flask.blueprints` | 0.1929 | 0.1929 | +0.0000 | 0 |
| 19 | `T-flask.json.tag` | 0.1923 | 0.1923 | +0.0000 | 0 |
| 20 | `T-flask.logging` | 0.1896 | 0.1896 | +0.0000 | 0 |
| 21 | `T-flask` | 0.1202 | 0.1202 | +0.0000 | 0 |
| 22 | `T-flask.typing` | 0.1164 | 0.1164 | +0.0000 | 0 |
| 23 | `T-flask.signals` | 0.1134 | 0.1134 | +0.0000 | 0 |
| 24 | `T-flask.__main__` | 0.0244 | 0.0244 | +0.0000 | 0 |
