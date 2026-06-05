import { tool } from "@opencode-ai/plugin"
import path from "node:path"
import fs from "node:fs/promises"
import { findProjectRoot, readCurrentRunDir } from "./lib/root.ts"
import {
  plan,
  type BriefSeed,
  type ModuleGraph,
  type PlannerConfig,
  type RawSignals,
  type StructuralObservation,
  type Task,
  type TaskBrief,
} from "./lib/planner.ts"

const GRAPH_NAME = "module_graph.json"
const SIGNALS_NAME = "raw_signals.json"
const TASKS_NAME = "tasks.json"
const PLAN_NAME = "plan.md"
const BRIEFS_DIR = "briefs"
const CONFIG_REL = path.join(
  ".opencode",
  "skills",
  "code-error-hunter",
  "planner.config.json",
)

const DEFAULT_CONFIG: PlannerConfig = {
  schema_version: 2,
  boundary_thresholds: {
    heavy_pair: 6,
    heavy_directed: 5,
    low_betweenness: 0.05,
  },
  priority_weights: {
    centrality: 0.3,
    complexity: 0.3,
    size: 0.15,
    user_focus: 0.25,
    kind_bonus: { module: 1.0, boundary: 1.0 },
  },
  neighbors_top_k: 5,
  exports_visible: 5,
  max_loc_for_size_score: 5000,
  context_soft_budget_kb: 300,
}

async function loadConfig(root: string): Promise<PlannerConfig> {
  const configPath = path.join(root, CONFIG_REL)
  try {
    const raw = await fs.readFile(configPath, "utf8")
    const parsed = JSON.parse(raw) as Partial<PlannerConfig> & Record<string, unknown>
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      boundary_thresholds: {
        ...DEFAULT_CONFIG.boundary_thresholds,
        ...(parsed.boundary_thresholds ?? {}),
      },
      priority_weights: {
        ...DEFAULT_CONFIG.priority_weights,
        ...(parsed.priority_weights ?? {}),
        kind_bonus: {
          ...DEFAULT_CONFIG.priority_weights.kind_bonus,
          ...(parsed.priority_weights?.kind_bonus ?? {}),
        },
      },
    } as PlannerConfig
  } catch {
    return DEFAULT_CONFIG
  }
}

export default tool({
  description:
    "Plan analysis tasks from the current run's module_graph.json + raw_signals.json. " +
    "Produces tasks.json (module + boundary tasks, prioritized), plan.md (human-readable summary), " +
    "and briefs/<task_id>.json (one brief per task with metric/graph/structural observations — " +
    "the LLM-driven planner-scout fills in semantic hints later). " +
    "Both build_graph and collect_signals must have run first. No LLM is called by this tool — every output is deterministic.",
  args: {
    user_focus: tool.schema
      .array(tool.schema.string())
      .optional()
      .describe(
        "Optional list of file path substrings the user wants to emphasize. Tasks whose primary file matches any substring get a user_focus bonus in the priority formula.",
      ),
  },
  async execute(args, ctx) {
    const root = await findProjectRoot(
      ctx as { worktree?: string; directory?: string },
      import.meta.url,
    )
    const { runId, runDir } = await readCurrentRunDir(root)

    const graphPath = path.join(runDir, GRAPH_NAME)
    const signalsPath = path.join(runDir, SIGNALS_NAME)
    try {
      await fs.access(graphPath)
    } catch {
      throw new Error(
        `Prerequisite missing: ${graphPath}. Run build_graph first.`,
      )
    }
    try {
      await fs.access(signalsPath)
    } catch {
      throw new Error(
        `Prerequisite missing: ${signalsPath}. Run collect_signals first.`,
      )
    }

    const graph = JSON.parse(await fs.readFile(graphPath, "utf8")) as ModuleGraph
    const signals = JSON.parse(
      await fs.readFile(signalsPath, "utf8"),
    ) as RawSignals
    const config = await loadConfig(root)

    if (graph.schema_version < 2) {
      throw new Error(
        `module_graph.json schema_version=${graph.schema_version}; planner requires >= v2 (with role/facade/exports/scc). Re-run build_graph.`,
      )
    }
    if (graph.schema_version < 3) {
      console.error(
        "module_graph.json is schema v2; triage will fall back to in_degree for blast_radius. Re-run build_graph for richer scoring.",
      )
    }

    const targetProjectRelative = path
      .relative(root, (graph as unknown as { project_root: string }).project_root)
      .replace(/\\/g, "/")

    const out = plan({
      runId,
      graph,
      signals,
      config,
      userFocus: args.user_focus,
      targetProjectRelative,
    })

    const tasksPath = path.join(runDir, TASKS_NAME)
    const planPath = path.join(runDir, PLAN_NAME)
    const tasksJson = JSON.stringify(out.tasks_json, null, 2)
    await fs.writeFile(tasksPath, tasksJson, "utf8")
    await fs.writeFile(planPath, out.plan_md, "utf8")

    // ── briefs: enrich each seed with structural greps from .py files ──
    const briefsDir = path.join(runDir, BRIEFS_DIR)
    await fs.mkdir(briefsDir, { recursive: true })

    let briefsWritten = 0
    let totalStructural = 0
    for (const seed of out.brief_seeds) {
      const task = out.tasks_json.tasks.find((x) => x.id === seed.task_id)
      if (!task) continue
      const structural = await scanStructuralObservations(root, task)
      const brief: TaskBrief = {
        ...seed,
        structural_observations: structural,
        investigation_brief: null,
        open_questions: [],
      }
      const briefPath = path.join(briefsDir, `${safeFileName(seed.task_id)}.json`)
      await fs.writeFile(briefPath, JSON.stringify(brief, null, 2), "utf8")
      briefsWritten += 1
      totalStructural += structural.length
    }

    const top3 = out.tasks_json.tasks.slice(0, 3).map((t) => ({
      id: t.id,
      type: t.type,
      priority: t.priority,
    }))

    return JSON.stringify(
      {
        ok: true,
        run_id: runId,
        outputs: {
          tasks: tasksPath,
          plan: planPath,
          briefs_dir: briefsDir,
        },
        stats: {
          ...out.tasks_json.stats,
          briefs_written: briefsWritten,
          structural_observations: totalStructural,
        },
        top3,
      },
      null,
      2,
    )
  },
})

// ─── structural greps ────────────────────────────────────────────────────

interface StructuralRule {
  kind: StructuralObservation["kind"]
  /**
   * Per-line regex. The planner reads each .py file once and matches every
   * line against every rule. Multiline patterns (e.g. multi-line def
   * signatures) are handled by the dedicated longSignatureScan.
   */
  pattern: RegExp
  note: (snippet: string) => string | null
}

const RULES: StructuralRule[] = [
  {
    kind: "mutable_default_argument",
    // def foo(..., x=[...]) or x={...} or x=set()
    pattern: /^\s*(?:async\s+)?def\s+\w+\s*\([^)]*=\s*(?:\[\s*\]?|\{\s*\}?|set\s*\(\s*\)|dict\s*\(\s*\)|list\s*\(\s*\))/,
    note: () => "Mutable object as default argument — see python-pitfalls B1.",
  },
  {
    kind: "bare_except",
    pattern: /^\s*except\s*:/,
    note: () => "Bare except — swallows KeyboardInterrupt/SystemExit. See B4.",
  },
  {
    kind: "broad_except",
    pattern: /^\s*except\s+(?:Exception|BaseException)\s*(?:as\s+\w+)?\s*:/,
    note: () => "Catching Exception is broad — verify it's intentional. See B4.",
  },
  {
    kind: "wildcard_import",
    pattern: /^\s*from\s+\S+\s+import\s+\*/,
    note: () => "Wildcard import — pollutes namespace. See B18.",
  },
  {
    kind: "is_for_literal",
    // x is "..." or x is 0 / 5 — but NOT `is None`, `is True`, `is False`
    pattern: /\bis\s+(?:["']|-?\d+\b)/,
    note: () => "`is` used with a literal — relies on CPython interning. Use `==`. See B6.",
  },
  {
    kind: "assert_statement",
    // We capture asserts that look like runtime validators (assert x > 0, ...)
    // and skip pytest-style ones with comparator-only patterns matched in tests/.
    pattern: /^\s*assert\s+\S/,
    note: (snippet) => {
      // pytest collections: assert x == y, assert called_with(...) — these are
      // legitimate. We surface all asserts in non-test code; the searcher
      // decides which ones look like prod validators.
      return snippet.includes("==") || snippet.includes("called")
        ? null
        : "Assert statement outside a test — disabled under `python -O`. See B5."
    },
  },
  {
    kind: "pickle_load",
    pattern: /\bpickle\.(?:loads?|Unpickler)\s*\(/,
    note: () => "pickle.load on potentially untrusted input — RCE channel. See B14.",
  },
  {
    kind: "yaml_unsafe_load",
    pattern: /\byaml\.load\s*\(/,
    note: (s) =>
      s.includes("Loader=")
        ? null
        : "yaml.load without Loader= is unsafe; use yaml.safe_load. See B14.",
  },
  {
    kind: "eval_or_exec",
    pattern: /\b(?:eval|exec)\s*\(/,
    note: () => "eval/exec — arbitrary code execution risk. See B14.",
  },
  {
    kind: "shell_true",
    pattern: /shell\s*=\s*True\b/,
    note: () => "subprocess shell=True — shell injection risk. See B14.",
  },
  {
    kind: "del_method",
    pattern: /^\s*def\s+__del__\s*\(/,
    note: () => "__del__ defined — GC ordering is unreliable, prefer context manager. See B13.",
  },
]

const LONG_SIGNATURE_PARAM_THRESHOLD = 6

async function scanStructuralObservations(
  root: string,
  task: Task,
): Promise<StructuralObservation[]> {
  const observations: StructuralObservation[] = []
  // task.files_to_read contains skill-relative POSIX paths; the brief is also
  // skill-relative for downstream consumers, but we resolve absolute for fs.
  for (const rel of task.files_to_read) {
    const abs = path.join(root, rel)
    let content: string
    try {
      content = await fs.readFile(abs, "utf8")
    } catch {
      continue
    }
    const lines = content.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      for (const rule of RULES) {
        if (!rule.pattern.test(line)) continue
        const note = rule.note(line)
        if (note === null) continue // rule explicitly suppressed this match
        observations.push({
          kind: rule.kind,
          file: rel,
          line: i + 1,
          snippet: line.trim().slice(0, 200),
          note,
        })
      }
    }
    // Long signatures span multiple physical lines; do a separate pass.
    observations.push(...scanLongSignatures(rel, content))
  }
  return observations
}

function scanLongSignatures(
  rel: string,
  content: string,
): StructuralObservation[] {
  const out: StructuralObservation[] = []
  // Match `def NAME(...):` allowing the parameter list to span newlines.
  // We intentionally use a global regex with `s` flag for `.` to span lines.
  const re = /^(?<indent>[ \t]*)(?:async\s+)?def\s+(?<name>\w+)\s*\((?<params>[\s\S]*?)\)\s*(?:->\s*[\w\[\], .|]+)?\s*:/gm
  let m: RegExpExecArray | null
  while ((m = re.exec(content)) !== null) {
    const params = (m.groups?.params ?? "").trim()
    if (!params) continue
    // Split params by top-level commas. We allow nested brackets / parens so
    // that `Dict[str, int]` doesn't split. A single-pass char scan is enough.
    const count = countTopLevelArgs(params)
    if (count <= LONG_SIGNATURE_PARAM_THRESHOLD) continue
    const startLine = content.slice(0, m.index).split(/\r?\n/).length
    const head = content.slice(m.index).split(/\r?\n/)[0]
    out.push({
      kind: "long_signature",
      file: rel,
      line: startLine,
      snippet: head.trim().slice(0, 200),
      note: `${count} parameters — long parameter list (Lanza/Marinescu A2). Consider grouping into a config object.`,
    })
  }
  return out
}

function countTopLevelArgs(params: string): number {
  let depth = 0
  let count = 1
  let sawNonWs = false
  for (let i = 0; i < params.length; i += 1) {
    const c = params[i]
    if (!/\s/.test(c)) sawNonWs = true
    if (c === "(" || c === "[" || c === "{") depth += 1
    else if (c === ")" || c === "]" || c === "}") depth -= 1
    else if (c === "," && depth === 0) count += 1
  }
  return sawNonWs ? count : 0
}

function safeFileName(taskId: string): string {
  // Task ids contain dots and slashes from module paths; keep them readable
  // but strip OS-unfriendly chars.
  return taskId.replace(/[^A-Za-z0-9_.\-]/g, "_")
}
