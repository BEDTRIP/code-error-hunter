# Project Map: ksrs-saxs (core package)

## Overview

- **Project root**: `playground/ksrs_saxs_copy`
- **Primary package**: `core`
- **Modules in graph**: 17 (from `module_graph.module_count`)
- **Modules outside graph**: 2 (from `raw_signals.totals.modules_outside_graph`)
- **SLOC**: 8865 (from `raw_signals.totals.sloc`)
- **Functions**: 680 (from `raw_signals.totals.function_count`)
- **Cycles**: 0 (from `module_graph.cycle_count`)

## Architectural overview

The `core` package implements a SAXS beamline control system with four main subsystems: device controllers (`core.controllers.*`) for hardware abstraction, device servers (`core.device_servers.*`) for Tango device simulation, orchestration (`core.orchestration.*`) for service lifecycle management, and macros (`core.macros.*`) for motion sequences. The architecture follows a layered design where controllers talk to device servers, orchestration coordinates services, and station acts as the main entry point. The `device_manager` subdirectory contains a substantial standalone component (4344 LOC) not captured in the dependency graph, suggesting it may be imported dynamically or used as a separate library.

## Modules

### Controllers subsystem
| Module | Role | SLOC | Functions | Max CC | Hot spots |
|---|---|---|---|---|---|
| `core.controllers.acs_motor_controller` | entry | 224 | 15 | 15 | `ACSMotorController.SendToCtrl` (CC=15), `ACSMotorController.GetAxisPar` (CC=12), `ACSMotorController.StateOne` (CC=10) |
| `core.controllers.configurable_controller` | isolated | 442 | 18 | 16 | `ConfigurableController.StateOne` (CC=16) |
| `core.controllers.configurable_switch` | isolated | 220 | 12 | 10 | `ConfigurableSwitchController.StateOne` (CC=10), `ConfigurableSwitchController.WriteOne` (CC=10) |
| `core.controllers` | isolated | 8 | 0 | 0 | — |

### Device servers subsystem
| Module | Role | SLOC | Functions | Max CC | Hot spots |
|---|---|---|---|---|---|
| `core.device_servers.acs_logging` | leaf | 70 | 2 | 2 | — |
| `core.device_servers.acs_motor_mock` | isolated | 272 | 42 | 3 | — |
| `core.device_servers` | isolated | 7 | 0 | 0 | — |

### Orchestration subsystem
| Module | Role | SLOC | Functions | Max CC | Hot spots |
|---|---|---|---|---|---|
| `core.orchestration` | entry | 5 | 0 | 0 | — |
| `core.orchestration.cli` | entry | 50 | 7 | 7 | — |
| `core.orchestration.config` | leaf | 39 | 8 | 3 | — |
| `core.orchestration.emulator_dashboard` | isolated | 39 | 1 | 3 | — |
| `core.orchestration.health_check` | leaf | 106 | 13 | 5 | — |
| `core.orchestration.manager` | hub | 117 | 7 | 11 | `ProcessOrchestrator.start_service` (CC=11) |
| `core.orchestration.station` | hub | 174 | 13 | 18 | `Station.start_service` (CC=18) |

### Macros subsystem
| Module | Role | SLOC | Functions | Max CC | Hot spots |
|---|---|---|---|---|---|
| `core.macros.saxs_motion` | isolated | 23 | 2 | 2 | — |
| `core.macros` | isolated | 0 | 0 | 0 | — |

### Package roots
| Module | Role | SLOC | Functions | Max CC | Hot spots |
|---|---|---|---|---|---|
| `core` | isolated | 0 | 0 | 0 | — |

### Modules outside graph†
| Module | Role | SLOC | Functions | Max CC | Hot spots |
|---|---|---|---|---|---|
| `core.device_manager.src` | — | 2875 | 255 | 30 | `SardanaPoolConfig.from_dict` (CC=30), `TangoEntityManager.merge_with` (CC=27), `TangoEntityManager.from_db` (CC=25), `TangoRegistrar.apply_access_control` (CC=25), `SardanaMacroServerConfig.discover` (CC=24) |
| `core.device_manager.tests` | — | 4194 | 285 | 23 | `TestSardanaScanWithYAMLConfig.test_scan_with_yaml_config` (CC=23), `TestSardanaTangoMotorControllerAnd2DDetector` (CC=20), `TestSardanaTangoMotorControllerAnd2DDetector.test_scan_with_tango_motor_controller_and_2d_detector` (CC=19), `TestSardanaTangoMotorController.test_scan_with_tango_motor_controller` (CC=17), `TestSardanaScanWithYAMLConfig.test_services_running` (CC=17) |

† Modules detected by radon but not included in dependency graph (likely namespace packages or dynamic imports).

## Module facades and public API

| Module | Facade | Exports (first 5) |
|---|---|---|
| `core` | `core/__init__.py` | — |
| `core.controllers.acs_motor_controller` | `core/controllers/acs_motor_controller.py` | `ACSMotorController` |
| `core.controllers.configurable_controller` | `core/controllers/configurable_controller.py` | `ConfigurableController` |
| `core.controllers.configurable_switch` | `core/controllers/configurable_switch.py` | `ConfigurableSwitchController` |
| `core.controllers` | `core/controllers/__init__.py` | — |
| `core.device_servers.acs_logging` | `core/device_servers/acs_logging.py` | `log_method`, `log_init` |
| `core.device_servers.acs_motor_mock` | `core/device_servers/acs_motor_mock.py` | `ACSController`, `ACSMotor` |
| `core.device_servers` | `core/device_servers/__init__.py` | — |
| `core.macros.saxs_motion` | `core/macros/saxs_motion.py` | `home` |
| `core.macros` | `core/macros/__init__.py` | — |
| `core.orchestration` | `core/orchestration/__init__.py` | `ProcessOrchestrator`, `TangoHealthCheck`, `StationConfig`, `Station`, `Service` |
| `core.orchestration.cli` | `core/orchestration/cli.py` | `Station`, `setup_logging`, `StationCLI`, `main` |
| `core.orchestration.config` | `core/orchestration/config.py` | `StationConfig` |
| `core.orchestration.emulator_dashboard` | `core/orchestration/emulator_dashboard.py` | `main` |
| `core.orchestration.health_check` | `core/orchestration/health_check.py` | `wait_for`, `TangoHealthCheck`, `TCPHealthCheck`, `EPICSHealthCheck` |
| `core.orchestration.manager` | `core/orchestration/manager.py` | `wait_for`, `ProcessOrchestrator` |
| `core.orchestration.station` | `core/orchestration/station.py` | `ProcessOrchestrator`, `StationConfig`, `TangoHealthCheck`, `TCPHealthCheck`, `EPICSHealthCheck`, `Service`, `Station`, `main` |

## Dependency graph

**Top nodes by betweenness**: `core.orchestration.station` (0.0125), all others have 0.0.

**Major flows**:
- `core.controllers.acs_motor_controller` → `core.device_servers.acs_logging` (controller to logging)
- `core.orchestration` → `core.orchestration.config`, `.health_check`, `.manager`, `.station` (orchestration package imports its submodules)
- `core.orchestration.cli` → `core.orchestration.station` (CLI depends on station)
- `core.orchestration.station` → `core.orchestration.config`, `.health_check`, `.manager` (station depends on config, health checks, and manager)
- `core.orchestration.manager` → `core.orchestration.health_check` (manager depends on health check)

**SCC**: `module_graph.scc_count` = 0 (no strongly connected components of size ≥ 2).

**Cycles**: Total count = 0, max cycle length = 4 (from `module_graph.cycle_max_len`). No cycles found.

## Critical hotspots

Functions with complexity >= 15 across all modules:

1. **`core.device_manager.src.SardanaPoolConfig.from_dict`** (CC=30, rank=D) — Complex YAML/configuration parsing with many conditional branches.
2. **`core.device_manager.src.TangoEntityManager.merge_with`** (CC=27, rank=D) — Entity merging logic with extensive validation and conflict resolution.
3. **`core.device_manager.src.TangoEntityManager.from_db`** (CC=25, rank=D) — Database deserialization with multiple error handling paths.
4. **`core.device_manager.src.TangoRegistrar.apply_access_control`** (CC=25, rank=D) — Access control rule application with nested conditionals.
5. **`core.device_manager.src.SardanaMacroServerConfig.discover`** (CC=24, rank=D) — Service discovery with network probing and validation.
6. **`core.device_manager.tests.TestSardanaScanWithYAMLConfig.test_scan_with_yaml_config`** (CC=23, rank=D) — Complex integration test setup and validation.
7. **`core.controllers.configurable_controller.ConfigurableController.StateOne`** (CC=16, rank=C) — State machine implementation with many transition conditions.
8. **`core.controllers.acs_motor_controller.ACSMotorController.SendToCtrl`** (CC=15, rank=C) — Hardware command dispatch with error handling and retry logic.
9. **`core.orchestration.station.Station.start_service`** (CC=18, rank=C) — Service startup orchestration with dependency resolution.

## Suspicious patterns

- **High complexity in configuration parsing**: `core.device_manager.src` contains 5 functions with CC ≥ 24, all related to configuration (`from_dict`, `discover`, `apply_access_control`, `merge_with`, `from_db`). This suggests configuration logic is overly complex and error-prone.
- **Test complexity mirrors production complexity**: `core.device_manager.tests` has test methods with CC up to 23, indicating tests are as complex as the code they test, reducing their maintainability.
- **Controller state machines are complex**: Three controller modules (`acs_motor_controller`, `configurable_controller`, `configurable_switch`) have `StateOne` methods with CC 10–16, suggesting state transition logic needs simplification.
- **Orchestration hub complexity**: `core.orchestration.station.Station.start_service` (CC=18) and `core.orchestration.manager.ProcessOrchestrator.start_service` (CC=11) both handle service startup with intricate logic.
- **Large module outside graph**: `core.device_manager.src` (2875 SLOC, 255 functions) and `core.device_manager.tests` (4194 SLOC, 285 functions) are not in the dependency graph, suggesting they may be imported dynamically or represent a separate component with unclear integration.
- **Many isolated modules**: 9 of 17 modules (53%) are `isolated` (no dependencies), which could indicate poor cohesion or missing architectural connections.

## Audit recommendations

1. **Prioritize `core.device_manager.src`** (outside graph, 2875 SLOC, max CC=30) — The largest and most complex component, with 5 functions at CC ≥ 24, all configuration-related. Likely contains error-prone parsing and validation logic.
2. **Examine `core.controllers.configurable_controller.ConfigurableController.StateOne`** (CC=16) — Complex state machine in a controller; review for simplification opportunities.
3. **Review `core.orchestration.station.Station.start_service`** (CC=18) — Central orchestration logic with high complexity; potential for race conditions or startup ordering bugs.
4. **Check `core.controllers.acs_motor_controller.ACSMotorController.SendToCtrl`** (CC=15) — Hardware communication with retry logic; error handling and timeout management need verification.
5. **Investigate `core.device_manager.tests` integration tests** (max CC=23) — Complex tests may indicate fragile integration points or insufficient abstraction.
6. **Analyze boundary between `core.orchestration.*` modules** — The orchestration subsystem has 2 hubs (`manager`, `station`) with bidirectional dependencies; review for circular dependency risks.
7. **Review isolated modules for missing connections** — 9 isolated modules may represent unused code or architectural gaps.