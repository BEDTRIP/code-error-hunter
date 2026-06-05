# Plan — task_20260506_2220

_Rescored after planner-scout. Priority = base_priority × (1 + min(scout_boost, max_boost))._

## Top tasks (rescored)

| # | id | type | priority | base | boost | scout_obs | rank_change |
|---|---|---|---|---|---|---|---|
| 1 | `T-flask.app` | module | 1.2256 | 0.6128 | +1.0000 | 5 | 1→0 |
| 2 | `B-scc1` | boundary | 1.1842 | 0.7401 | +0.6000 | 3 | 0→1 |
| 3 | `T-flask.cli` | module | 0.8859 | 0.5537 | +0.6000 | 3 | 3→2 |
| 4 | `B-pair-flask.app_flask.signals` | boundary | 0.7608 | 0.5852 | +0.3000 | 3 | 2→3 |
| 5 | `T-flask.globals` | module | 0.5845 | 0.4175 | +0.4000 | 3 | — |
| 6 | `T-flask.config` | module | 0.4561 | 0.2339 | +0.9500 | 3 | 12→5 |
| 7 | `T-flask.testing` | module | 0.3954 | 0.2471 | +0.6000 | 3 | 10→6 |
| 8 | `T-flask.views` | module | 0.3920 | 0.2376 | +0.6500 | 3 | 11→7 |
| 9 | `T-flask.wrappers` | module | 0.3631 | 0.3631 | +0.0000 | 0 | 5→8 |
| 10 | `T-flask.debughelpers` | module | 0.3526 | 0.3526 | +0.0000 | 0 | 6→9 |
| 11 | `T-flask.helpers` | module | 0.3498 | 0.3498 | +0.0000 | 0 | 7→10 |
| 12 | `T-flask.json` | module | 0.3450 | 0.2300 | +0.5000 | 3 | 13→11 |
| 13 | `B-pair-flask_flask.signals` | boundary | 0.3297 | 0.2127 | +0.5500 | 3 | 14→12 |
| 14 | `T-flask.logging` | module | 0.3223 | 0.1896 | +0.7000 | 2 | 19→13 |
| 15 | `T-flask.templating` | module | 0.2887 | 0.2062 | +0.4000 | 2 | 16→14 |

## Rank movement

- Total rank changes: **20** of 24
- Moved into top-10: `T-flask.config`, `T-flask.testing`, `T-flask.views`
- Moved out of top-10: `T-flask.ctx`, `T-flask.helpers`, `T-flask.sessions`

## Scout hit distribution

| smell_hint | hits | weight |
|---|---|---|
| A7 | 11 | 0.2 |
| A5 | 7 | 0.2 |
| A1 | 5 | 0.2 |
| A4 | 4 | 0.15 |
| boundary_analysis | 3 | 0.1 |
| B7 | 3 | 0.2 |
| B15 | 2 | 0.5 |
| B21 | 2 | 0.15 |
| B23 | 1 | 0.2 |
| maintenance | 1 | 0.1 |
| architecture | 1 | 0.1 |
| A3 | 1 | 0.2 |
| A8 | 1 | 0.2 |
| B10 | 1 | 0.25 |
| B11 | 1 | 0.3 |
| B7/B8 | 1 | 0.1 |
| B8 | 1 | 0.2 |

## All tasks

| # | id | priority | base | boost | scout_obs |
|---|---|---|---|---|---|
| 1 | `T-flask.app` | 1.2256 | 0.6128 | +1.0000 | 5 |
| 2 | `B-scc1` | 1.1842 | 0.7401 | +0.6000 | 3 |
| 3 | `T-flask.cli` | 0.8859 | 0.5537 | +0.6000 | 3 |
| 4 | `B-pair-flask.app_flask.signals` | 0.7608 | 0.5852 | +0.3000 | 3 |
| 5 | `T-flask.globals` | 0.5845 | 0.4175 | +0.4000 | 3 |
| 6 | `T-flask.config` | 0.4561 | 0.2339 | +0.9500 | 3 |
| 7 | `T-flask.testing` | 0.3954 | 0.2471 | +0.6000 | 3 |
| 8 | `T-flask.views` | 0.3920 | 0.2376 | +0.6500 | 3 |
| 9 | `T-flask.wrappers` | 0.3631 | 0.3631 | +0.0000 | 0 |
| 10 | `T-flask.debughelpers` | 0.3526 | 0.3526 | +0.0000 | 0 |
| 11 | `T-flask.helpers` | 0.3498 | 0.3498 | +0.0000 | 0 |
| 12 | `T-flask.json` | 0.3450 | 0.2300 | +0.5000 | 3 |
| 13 | `B-pair-flask_flask.signals` | 0.3297 | 0.2127 | +0.5500 | 3 |
| 14 | `T-flask.logging` | 0.3223 | 0.1896 | +0.7000 | 2 |
| 15 | `T-flask.templating` | 0.2887 | 0.2062 | +0.4000 | 2 |
| 16 | `T-flask.json.provider` | 0.2854 | 0.2114 | +0.3500 | 2 |
| 17 | `T-flask.ctx` | 0.2797 | 0.2797 | +0.0000 | 0 |
| 18 | `T-flask.json.tag` | 0.2596 | 0.1923 | +0.3500 | 2 |
| 19 | `T-flask.sessions` | 0.2584 | 0.2584 | +0.0000 | 0 |
| 20 | `T-flask.blueprints` | 0.2315 | 0.1929 | +0.2000 | 1 |
| 21 | `T-flask.typing` | 0.1630 | 0.1164 | +0.4000 | 2 |
| 22 | `T-flask` | 0.1442 | 0.1202 | +0.2000 | 1 |
| 23 | `T-flask.signals` | 0.1304 | 0.1134 | +0.1500 | 1 |
| 24 | `T-flask.__main__` | 0.0281 | 0.0244 | +0.1500 | 1 |
