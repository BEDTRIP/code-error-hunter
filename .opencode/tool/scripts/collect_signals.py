"""
Collect deterministic per-module signals (radon raw + cyclomatic complexity + maintainability index)
for a Python project. The aggregation depth and the canonical module list are taken from an existing
module_graph.json — the contract is that this script never invents a module that the graph hasn't seen,
and never reuses a different aggregation depth than the graph did.

Output: JSON to stdout with the schema documented at the bottom of this file.
The wrapping TS tool (.opencode/tool/collect_signals.ts) writes the JSON into the run folder.

Usage:
    python collect_signals.py <project_root> <pkg> [<pkg> ...] --graph=<path>

Arguments:
    project_root   Absolute path to the project root.
    pkg            One or more importable top-level package names (e.g. "flask"). Must match the
                   packages used to build the graph.
    --graph=<path> Absolute path to module_graph.json from the same run. Required.
                   The script reads aggregation_depth and the node list from it.
"""

from __future__ import annotations

import json
import pathlib
import sys
from collections import defaultdict
from typing import Any


def _fail(code: str, msg: str, **extra: Any) -> "None":
    payload = {"error": code, "message": msg}
    payload.update(extra)
    print(json.dumps(payload), file=sys.stderr)
    sys.exit(2)


def _parse_args(argv: list[str]) -> tuple[pathlib.Path, list[str], pathlib.Path]:
    if len(argv) < 3:
        _fail(
            "usage",
            "collect_signals.py <project_root> <pkg> [<pkg> ...] --graph=<path>",
        )

    project_root = pathlib.Path(argv[1]).resolve()
    if not project_root.is_dir():
        _fail("bad_project_root", f"not a directory: {project_root}")

    graph_path: pathlib.Path | None = None
    packages: list[str] = []
    for arg in argv[2:]:
        if arg.startswith("--graph="):
            graph_path = pathlib.Path(arg.split("=", 1)[1]).resolve()
        elif arg.startswith("--"):
            _fail("unknown_flag", f"unknown flag: {arg}")
        else:
            packages.append(arg)

    if not packages:
        _fail("no_packages", "at least one package name is required")
    if graph_path is None:
        _fail("no_graph", "--graph=<path> is required (build_graph must run before collect_signals)")
    if not graph_path.is_file():
        _fail("graph_missing", f"module_graph.json not found at {graph_path}")

    return project_root, packages, graph_path


def _find_package_dir(project_root: pathlib.Path, pkg: str) -> pathlib.Path:
    """
    Locate the on-disk directory for a top-level package. Accepts both flat layout
    (project_root/<pkg>/__init__.py) and src layout (project_root/src/<pkg>/__init__.py).
    """
    parts = pkg.split(".")
    for base in (project_root, project_root / "src"):
        candidate = base.joinpath(*parts)
        if (candidate / "__init__.py").is_file() or candidate.is_dir():
            return candidate
    _fail("package_dir_missing", f"could not locate package directory for '{pkg}' under {project_root}")
    raise SystemExit(2)  # for type checkers


def _file_to_fqn(file_path: pathlib.Path, pkg_dir: pathlib.Path, pkg_name: str) -> str:
    rel = file_path.relative_to(pkg_dir).with_suffix("")
    parts = list(rel.parts)
    if parts and parts[-1] == "__init__":
        parts = parts[:-1]
    if not parts:
        return pkg_name
    return pkg_name + "." + ".".join(parts)


def _aggregate_to_module(fqn: str, depth: int) -> str:
    parts = fqn.split(".")
    if len(parts) <= depth:
        return fqn
    return ".".join(parts[:depth])


def _collect(
    project_root: pathlib.Path,
    packages: list[str],
    graph_path: pathlib.Path,
) -> dict[str, Any]:
    try:
        from radon.raw import analyze  # type: ignore[import-not-found]
        from radon.complexity import cc_visit, cc_rank  # type: ignore[import-not-found]
        from radon.metrics import mi_visit, mi_rank  # type: ignore[import-not-found]
        import radon  # type: ignore[import-not-found]
    except ImportError as e:
        _fail(
            "missing_dependency",
            f"radon not installed in this Python: {e}",
            python=sys.executable,
        )

    try:
        with graph_path.open("r", encoding="utf-8") as fh:
            graph = json.load(fh)
    except json.JSONDecodeError as e:
        _fail("graph_invalid", f"could not parse {graph_path}: {e}")

    depth = int(graph.get("aggregation_depth", 3))
    graph_nodes: set[str] = {n["id"] for n in graph.get("nodes", [])}

    per_file: list[dict[str, Any]] = []
    file_count = 0

    for pkg in packages:
        pkg_dir = _find_package_dir(project_root, pkg)
        for py in pkg_dir.rglob("*.py"):
            if any(part in {"__pycache__"} or part.startswith(".") for part in py.parts):
                continue
            file_count += 1
            try:
                source = py.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError) as e:
                per_file.append({
                    "file": str(py.relative_to(project_root)),
                    "error": f"read_failed: {e}",
                })
                continue

            try:
                raw = analyze(source)
                raw_metrics = {
                    "loc": raw.loc,
                    "lloc": raw.lloc,
                    "sloc": raw.sloc,
                    "comments": raw.comments,
                    "multi": raw.multi,
                    "blank": raw.blank,
                }
            except Exception as e:
                raw_metrics = {"error": f"raw_failed: {e}"}

            try:
                cc_blocks = cc_visit(source)
                cc_funcs = [
                    {
                        "name": getattr(b, "fullname", b.name),
                        "complexity": b.complexity,
                        "rank": cc_rank(b.complexity),
                        "line": b.lineno,
                    }
                    for b in cc_blocks
                ]
            except Exception as e:
                cc_funcs = []
                raw_metrics["cc_error"] = f"cc_failed: {e}"

            try:
                mi_value = mi_visit(source, multi=True)
            except Exception:
                mi_value = None

            fqn = _file_to_fqn(py, pkg_dir, pkg)
            per_file.append({
                "file": str(py.relative_to(project_root)).replace("\\", "/"),
                "fqn": fqn,
                "module": _aggregate_to_module(fqn, depth),
                **raw_metrics,
                "functions": cc_funcs,
                "mi": round(float(mi_value), 2) if mi_value is not None else None,
                "mi_rank": mi_rank(mi_value) if mi_value is not None else None,
            })

    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for f in per_file:
        if "module" in f:
            grouped[f["module"]].append(f)

    modules: dict[str, dict[str, Any]] = {}
    for mod, files in grouped.items():
        ok = [f for f in files if "error" not in f]
        loc = sum(int(f.get("loc", 0)) for f in ok)
        sloc = sum(int(f.get("sloc", 0)) for f in ok)
        comments = sum(int(f.get("comments", 0)) for f in ok)
        blank = sum(int(f.get("blank", 0)) for f in ok)
        all_funcs: list[dict[str, Any]] = []
        for f in ok:
            for fn in f.get("functions", []):
                all_funcs.append({**fn, "file": f["file"]})
        complexities = [fn["complexity"] for fn in all_funcs]
        mis = [f["mi"] for f in ok if f.get("mi") is not None]
        high_cc = sorted(
            (fn for fn in all_funcs if fn["complexity"] >= 10),
            key=lambda x: -x["complexity"],
        )[:5]
        modules[mod] = {
            "files": len(files),
            "in_graph": mod in graph_nodes,
            "loc": loc,
            "sloc": sloc,
            "comments": comments,
            "blank": blank,
            "function_count": len(all_funcs),
            "max_cc": max(complexities) if complexities else 0,
            "avg_cc": round(sum(complexities) / len(complexities), 2) if complexities else 0.0,
            "high_cc_funcs": high_cc,
            "mi": round(sum(mis) / len(mis), 2) if mis else None,
            "mi_rank": mi_rank(sum(mis) / len(mis)) if mis else None,
        }

    totals = {
        "files_total": file_count,
        "files_with_error": sum(1 for f in per_file if "error" in f),
        "loc": sum(m["loc"] for m in modules.values()),
        "sloc": sum(m["sloc"] for m in modules.values()),
        "function_count": sum(m["function_count"] for m in modules.values()),
        "modules_in_graph": sum(1 for m in modules.values() if m["in_graph"]),
        "modules_outside_graph": sum(1 for m in modules.values() if not m["in_graph"]),
        "modules_with_high_cc": sum(1 for m in modules.values() if m["max_cc"] >= 15),
    }

    return {
        "schema_version": 2,
        "project_root": str(project_root),
        "packages": packages,
        "aggregation_depth": depth,
        "tool_versions": {"radon": radon.__version__},
        "graph_module_count": len(graph_nodes),
        "modules": modules,
        "totals": totals,
    }


def main(argv: list[str]) -> None:
    project_root, packages, graph_path = _parse_args(argv)
    result = _collect(project_root, packages, graph_path)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main(sys.argv)
