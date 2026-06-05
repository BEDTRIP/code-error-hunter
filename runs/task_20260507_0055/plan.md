# Plan — task_20260507_0055

_Rescored after planner-scout. Priority = base_priority × (1 + min(scout_boost, max_boost))._

## Top tasks (rescored)

| # | id | type | priority | base | boost | scout_obs | rank_change |
|---|---|---|---|---|---|---|---|
| 1 | `T-core.orchestration.station` | module | 0.9637 | 0.6023 | +0.6000 | 3 | — |
| 2 | `T-core.orchestration.manager` | module | 0.5904 | 0.3809 | +0.5500 | 3 | — |
| 3 | `T-core.controllers.configurable_switch` | module | 0.4828 | 0.3115 | +0.5500 | 2 | 5→2 |
| 4 | `T-core.controllers.acs_motor_controller` | module | 0.3744 | 0.3744 | +0.0000 | 0 | 2→3 |
| 5 | `T-core.controllers.configurable_controller` | module | 0.3532 | 0.3532 | +0.0000 | 0 | 3→4 |
| 6 | `T-core.orchestration.config` | module | 0.3329 | 0.2296 | +0.4500 | 2 | 6→5 |
| 7 | `T-core.orchestration.health_check` | module | 0.3188 | 0.3188 | +0.0000 | 0 | 4→6 |
| 8 | `T-core.device_servers.acs_logging` | module | 0.3003 | 0.1820 | +0.6500 | 2 | — |
| 9 | `T-core.orchestration.emulator_dashboard` | module | 0.2597 | 0.1574 | +0.6500 | 2 | 9→8 |
| 10 | `T-core.orchestration.cli` | module | 0.2215 | 0.1704 | +0.3000 | 2 | 8→9 |
| 11 | `T-core.device_servers.acs_motor_mock` | module | 0.2176 | 0.1554 | +0.4000 | 2 | — |
| 12 | `T-core.macros.saxs_motion` | module | 0.1138 | 0.1138 | +0.0000 | 0 | — |
| 13 | `T-core.controllers` | module | 0.0452 | 0.0452 | +0.0000 | 0 | — |
| 14 | `T-core.device_servers` | module | 0.0438 | 0.0438 | +0.0000 | 0 | — |
| 15 | `T-core.orchestration` | module | 0.0421 | 0.0366 | +0.1500 | 1 | — |

## Rank movement

- Total rank changes: **7** of 17
- Moved into top-10: _(none)_
- Moved out of top-10: _(none)_

## Scout hit distribution

| smell_hint | hits | weight |
|---|---|---|
| B21 | 7 | 0.15 |
| A4 | 3 | 0.15 |
| A7 | 2 | 0.2 |
| B10 | 2 | 0.25 |
| B15 | 2 | 0.5 |
| A5 | 1 | 0.2 |
| A1 | 1 | 0.2 |
| B12 | 1 | 0.3 |
| B11 | 1 | 0.3 |
| A3 | 1 | 0.2 |

## All tasks

| # | id | priority | base | boost | scout_obs |
|---|---|---|---|---|---|
| 1 | `T-core.orchestration.station` | 0.9637 | 0.6023 | +0.6000 | 3 |
| 2 | `T-core.orchestration.manager` | 0.5904 | 0.3809 | +0.5500 | 3 |
| 3 | `T-core.controllers.configurable_switch` | 0.4828 | 0.3115 | +0.5500 | 2 |
| 4 | `T-core.controllers.acs_motor_controller` | 0.3744 | 0.3744 | +0.0000 | 0 |
| 5 | `T-core.controllers.configurable_controller` | 0.3532 | 0.3532 | +0.0000 | 0 |
| 6 | `T-core.orchestration.config` | 0.3329 | 0.2296 | +0.4500 | 2 |
| 7 | `T-core.orchestration.health_check` | 0.3188 | 0.3188 | +0.0000 | 0 |
| 8 | `T-core.device_servers.acs_logging` | 0.3003 | 0.1820 | +0.6500 | 2 |
| 9 | `T-core.orchestration.emulator_dashboard` | 0.2597 | 0.1574 | +0.6500 | 2 |
| 10 | `T-core.orchestration.cli` | 0.2215 | 0.1704 | +0.3000 | 2 |
| 11 | `T-core.device_servers.acs_motor_mock` | 0.2176 | 0.1554 | +0.4000 | 2 |
| 12 | `T-core.macros.saxs_motion` | 0.1138 | 0.1138 | +0.0000 | 0 |
| 13 | `T-core.controllers` | 0.0452 | 0.0452 | +0.0000 | 0 |
| 14 | `T-core.device_servers` | 0.0438 | 0.0438 | +0.0000 | 0 |
| 15 | `T-core.orchestration` | 0.0421 | 0.0366 | +0.1500 | 1 |
| 16 | `T-core` | 0.0140 | 0.0122 | +0.1500 | 1 |
| 17 | `T-core.macros` | 0.0000 | 0.0000 | +0.1500 | 1 |
