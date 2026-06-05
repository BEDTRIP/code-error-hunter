"""
Build a deterministic Python module-dependency graph for a project using grimp.

Output: JSON to stdout with the schema documented at the bottom of this file.
The wrapping TS tool (.opencode/tool/build_graph.ts) is responsible for writing
the JSON into .opencode/runs/<RUN_ID>/module_graph.json.

Usage:
    python build_python_graph.py <project_root> <pkg> [<pkg> ...] [--depth=N]

Arguments:
    project_root   Absolute path to the project root. Will be prepended to sys.path
                   (along with <project_root>/src if it exists).
    pkg            One or more importable top-level package names (e.g. "flask").
    --depth=N      Aggregation depth. 1 = collapse everything to root packages,
                   2 = coarse (e.g. flask.json instead of flask.json.tag),
                   3 = default (e.g. flask.json.tag, flask.sansio.app are visible),
                   4+ = finer. Must be >= 1.

Exits non-zero with a JSON error blob on stderr if anything fails.
"""

from __future__ import annotations

import ast
import json
import pathlib
import sys
from typing import Any, Iterable

EXPORTS_LIMIT = 30
ROLE_PERCENTILE_HIGH = 0.75


def _fail(code: str, msg: str, **extra: Any) -> "None":
    payload = {"error": code, "message": msg}
    payload.update(extra)
    print(json.dumps(payload), file=sys.stderr)
    sys.exit(2)


def _parse_args(argv: list[str]) -> tuple[pathlib.Path, list[str], int]:
    if len(argv) < 3:
        _fail(
            "usage",
            "build_python_graph.py <project_root> <pkg> [<pkg> ...] [--depth=N]",
        )

    project_root = pathlib.Path(argv[1]).resolve()
    if not project_root.is_dir():
        _fail("bad_project_root", f"not a directory: {project_root}")

    depth = 3
    packages: list[str] = []
    for arg in argv[2:]:
        if arg.startswith("--depth="):
            try:
                depth = int(arg.split("=", 1)[1])
            except ValueError:
                _fail("bad_depth", f"--depth must be an integer, got '{arg}'")
            if depth < 1:
                _fail("bad_depth", f"--depth must be >= 1, got {depth}")
        elif arg.startswith("--"):
            _fail("unknown_flag", f"unknown flag: {arg}")
        else:
            packages.append(arg)

    if not packages:
        _fail("no_packages", "at least one package name is required")

    return project_root, packages, depth


def _prepare_sys_path(project_root: pathlib.Path) -> list[str]:
    """
    Make sure the project's top-level packages are importable. We accept both
    "flat layout" (package directly under project_root) and "src layout"
    (package under project_root/src).
    """
    added: list[str] = []
    src = project_root / "src"
    for candidate in (project_root, src):
        if candidate.is_dir():
            sp = str(candidate)
            if sp not in sys.path:
                sys.path.insert(0, sp)
                added.append(sp)
    return added


def _aggregate_to_module(fqn: str, depth: int) -> str:
    parts = fqn.split(".")
    if len(parts) <= depth:
        return fqn
    return ".".join(parts[:depth])


def _module_to_paths(fqn: str, project_root: pathlib.Path) -> list[pathlib.Path]:
    """Resolve a fully-qualified module to actual filesystem paths.

    Tries both src-layout and flat-layout. Returns at most one __init__.py
    (if it's a package) and at most one direct .py file (if it's a module).
    """
    parts = fqn.split(".")
    paths: list[pathlib.Path] = []
    for base in (project_root / "src", project_root):
        if not base.is_dir():
            continue
        pkg_init = base.joinpath(*parts) / "__init__.py"
        if pkg_init.is_file() and pkg_init not in paths:
            paths.append(pkg_init)
        mod_file = base.joinpath(*parts).with_suffix(".py")
        if mod_file.is_file() and mod_file not in paths:
            paths.append(mod_file)
    return paths


def _find_facade(
    aggregated_id: str,
    original_modules: list[str],
    project_root: pathlib.Path,
) -> pathlib.Path | None:
    """Pick the 'main' file for an aggregated module.

    Priority:
      1. __init__.py of the aggregated id itself (the package head).
      2. <aggregated_id>.py file matching the id directly.
      3. Among original modules under this aggregated id: __init__.py whose
         path matches the aggregated id (deeper packages collapsed in).
      4. The largest .py file by byte size among original modules.
    """
    direct = _module_to_paths(aggregated_id, project_root)
    for p in direct:
        if p.name == "__init__.py":
            return p
    for p in direct:
        if p.suffix == ".py":
            return p

    candidates: list[pathlib.Path] = []
    for orig in original_modules:
        for p in _module_to_paths(orig, project_root):
            if p not in candidates:
                candidates.append(p)
    if not candidates:
        return None

    aggregated_init_tail = pathlib.Path(*aggregated_id.split(".")) / "__init__.py"
    for c in candidates:
        if str(c).replace("\\", "/").endswith(str(aggregated_init_tail).replace("\\", "/")):
            return c

    return max(candidates, key=lambda p: p.stat().st_size)


def _extract_exports(facade: pathlib.Path) -> list[str]:
    """Extract public top-level symbols from a Python file.

    Includes:
      - top-level ClassDef
      - top-level FunctionDef / AsyncFunctionDef
      - relative re-exports: `from .x import Y` and `from .x import Y as Y`
        (relative-only — `level > 0` — to avoid leaking external imports
        like `from typing import Any` as fake exports)

    Filtering:
      - skips names with a leading underscore
      - if `__all__` is defined as a list/tuple of string literals, only
        names listed in __all__ are returned (in __all__ order)
      - otherwise returns symbols in source order
      - capped at EXPORTS_LIMIT
    """
    try:
        source = facade.read_text(encoding="utf-8", errors="replace")
        tree = ast.parse(source, filename=str(facade))
    except (OSError, SyntaxError):
        return []

    dunder_all: list[str] | None = None
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(t, ast.Name) and t.id == "__all__" for t in node.targets
        ):
            value = node.value
            if isinstance(value, (ast.List, ast.Tuple)):
                names: list[str] = []
                for elt in value.elts:
                    if isinstance(elt, ast.Constant) and isinstance(elt.value, str):
                        names.append(elt.value)
                dunder_all = names
                break

    collected: list[str] = []
    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            if not node.name.startswith("_"):
                collected.append(node.name)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if not node.name.startswith("_"):
                collected.append(node.name)
        elif isinstance(node, ast.ImportFrom) and (node.level or 0) > 0:
            for alias in node.names:
                exported = alias.asname or alias.name
                if exported and exported != "*" and not exported.startswith("_"):
                    collected.append(exported)

    seen: set[str] = set()
    ordered: list[str] = []
    for name in collected:
        if name not in seen:
            seen.add(name)
            ordered.append(name)

    if dunder_all is not None:
        return [n for n in dunder_all if n in seen][:EXPORTS_LIMIT]

    return ordered[:EXPORTS_LIMIT]


def _percentile(values: list[float], q: float) -> float:
    """Linear-interpolation percentile. q in [0, 1]. Empty input → 0.0."""
    if not values:
        return 0.0
    s = sorted(values)
    if len(s) == 1:
        return s[0]
    pos = q * (len(s) - 1)
    low = int(pos)
    high = min(low + 1, len(s) - 1)
    frac = pos - low
    return s[low] * (1 - frac) + s[high] * frac


def _classify_role(in_deg: int, out_deg: int, in_p75: float, out_p75: float) -> str:
    """Categorize a node by its in/out degree relative to project percentiles.

    Roles:
      isolated  - in==0 and out==0 (likely dead or stub)
      entry     - nobody imports it but it imports others (CLI / __main__)
      leaf      - imported by others but imports nothing in-graph (pure data/types)
      hub       - high in_degree AND high out_degree (mediator)
      utility   - high in_degree, low out_degree (popular but self-sufficient)
      regular   - everything else
    """
    if in_deg == 0 and out_deg == 0:
        return "isolated"
    if in_deg == 0 and out_deg > 0:
        return "entry"
    if out_deg == 0 and in_deg > 0:
        return "leaf"
    if in_deg >= in_p75 and out_deg >= out_p75:
        return "hub"
    if in_deg >= in_p75:
        return "utility"
    return "regular"


def _group_by_aggregation(
    originals: Iterable[str], depth: int
) -> dict[str, list[str]]:
    grouped: dict[str, list[str]] = {}
    for m in originals:
        agg = _aggregate_to_module(m, depth)
        grouped.setdefault(agg, []).append(m)
    return grouped


def _build(project_root: pathlib.Path, packages: list[str], depth: int) -> dict[str, Any]:
    try:
        import grimp  # type: ignore[import-not-found]
        import networkx as nx  # type: ignore[import-not-found]
    except ImportError as e:
        _fail(
            "missing_dependency",
            f"grimp/networkx not installed in this Python: {e}",
            python=sys.executable,
        )

    cache_dir = project_root / ".opencode" / "runs" / ".grimp-cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    try:
        graph = grimp.build_graph(  # type: ignore[attr-defined]
            *packages,
            include_external_packages=False,
            cache_dir=str(cache_dir),
        )
    except Exception as e:
        _fail(
            "grimp_build_failed",
            f"grimp.build_graph({packages!r}) failed: {e}",
            python=sys.executable,
            sys_path_head=sys.path[:5],
        )

    file_edges: list[dict[str, Any]] = []
    for module in sorted(graph.modules):
        for imported in sorted(graph.find_modules_directly_imported_by(module)):
            try:
                details = graph.get_import_details(importer=module, imported=imported)
            except Exception:
                details = []
            if not details:
                file_edges.append({
                    "from": module,
                    "to": imported,
                    "line": None,
                })
                continue
            for d in details:
                file_edges.append({
                    "from": module,
                    "to": imported,
                    "line": getattr(d, "line_number", None),
                })

    mod_graph = nx.DiGraph()
    for module in graph.modules:
        mod_graph.add_node(_aggregate_to_module(module, depth))

    for edge in file_edges:
        a = _aggregate_to_module(edge["from"], depth)
        b = _aggregate_to_module(edge["to"], depth)
        if a == b:
            continue
        if mod_graph.has_edge(a, b):
            mod_graph[a][b]["weight"] += 1
        else:
            mod_graph.add_edge(a, b, weight=1)

    metrics: dict[str, dict[str, Any]] = {}
    for n in mod_graph.nodes:
        metrics[n] = {
            "in_degree": mod_graph.in_degree(n),
            "out_degree": mod_graph.out_degree(n),
        }
    try:
        bc = nx.betweenness_centrality(mod_graph)
        for n, value in bc.items():
            metrics[n]["betweenness"] = round(float(value), 4)
    except Exception:
        pass

    # Transitive degrees power blast_radius scoring at the triage stage. For a
    # node n, transitive_in_degree is the count of *all* nodes that can
    # eventually reach n via any path length; transitive_out_degree is
    # the count of nodes n can eventually reach. Self is excluded.
    # On cyclic graphs (e.g. our 14-module SCC) transitive numbers are
    # large and informative — that is exactly the point.
    try:
        reverse_graph = mod_graph.reverse(copy=False)
        for n in mod_graph.nodes:
            metrics[n]["transitive_in_degree"] = len(nx.descendants(reverse_graph, n))
            metrics[n]["transitive_out_degree"] = len(nx.descendants(mod_graph, n))
    except Exception:
        for n in mod_graph.nodes:
            metrics[n].setdefault("transitive_in_degree", metrics[n]["in_degree"])
            metrics[n].setdefault("transitive_out_degree", metrics[n]["out_degree"])

    in_values = [float(metrics[n]["in_degree"]) for n in mod_graph.nodes]
    out_values = [float(metrics[n]["out_degree"]) for n in mod_graph.nodes]
    in_p75 = _percentile(in_values, ROLE_PERCENTILE_HIGH)
    out_p75 = _percentile(out_values, ROLE_PERCENTILE_HIGH)
    for n in mod_graph.nodes:
        metrics[n]["role"] = _classify_role(
            int(metrics[n]["in_degree"]),
            int(metrics[n]["out_degree"]),
            in_p75,
            out_p75,
        )

    aggregated_to_originals = _group_by_aggregation(graph.modules, depth)
    for n in mod_graph.nodes:
        originals = aggregated_to_originals.get(n, [])
        facade = _find_facade(n, originals, project_root)
        if facade is not None:
            try:
                rel = facade.relative_to(project_root)
                metrics[n]["facade"] = str(rel).replace("\\", "/")
            except ValueError:
                metrics[n]["facade"] = str(facade).replace("\\", "/")
            metrics[n]["exports"] = _extract_exports(facade)
        else:
            metrics[n]["facade"] = None
            metrics[n]["exports"] = []

    sccs: list[list[str]] = []
    try:
        for component in nx.strongly_connected_components(mod_graph):
            if len(component) >= 2:
                sccs.append(sorted(component))
        sccs.sort(key=lambda c: (-len(c), c[0] if c else ""))
    except Exception:
        sccs = []

    cycles: list[list[str]] = []
    cycles_truncated = False
    cycle_max_len = 4
    cycle_limit = 100
    try:
        for c in nx.simple_cycles(mod_graph, length_bound=cycle_max_len):
            cycles.append(list(c))
            if len(cycles) >= cycle_limit:
                cycles_truncated = True
                break
    except Exception:
        cycles = []

    role_distribution: dict[str, int] = {}
    for n in mod_graph.nodes:
        role_distribution[metrics[n]["role"]] = role_distribution.get(metrics[n]["role"], 0) + 1

    return {
        "schema_version": 3,
        "project_root": str(project_root),
        "packages": packages,
        "aggregation_depth": depth,
        "file_module_count": len(graph.modules),
        "module_count": mod_graph.number_of_nodes(),
        "edge_count": mod_graph.number_of_edges(),
        "file_edge_count": len(file_edges),
        "cycle_count": len(cycles),
        "cycle_max_len": cycle_max_len,
        "cycles_truncated": cycles_truncated,
        "scc_count": len(sccs),
        "role_distribution": role_distribution,
        "nodes": [{"id": n} for n in sorted(mod_graph.nodes)],
        "edges": [
            {"from": u, "to": v, "weight": d["weight"]}
            for u, v, d in mod_graph.edges(data=True)
        ],
        "file_edges": file_edges,
        "metrics": metrics,
        "scc": sccs,
        "cycles": cycles,
    }


def main(argv: list[str]) -> None:
    project_root, packages, depth = _parse_args(argv)
    _prepare_sys_path(project_root)
    result = _build(project_root, packages, depth)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main(sys.argv)
