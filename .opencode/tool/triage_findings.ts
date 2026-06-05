import { tool } from "@opencode-ai/plugin"
import path from "node:path"
import fs from "node:fs/promises"
import { findProjectRoot, readCurrentRunDir } from "./lib/root.ts"
import {
  triage,
  parseAndValidate,
  type TriageConfig,
  type ModuleGraphInput,
  type TasksJsonInput,
  type FindingInput,
  type RejectedFinding,
} from "./lib/triage.ts"

const GRAPH_NAME = "module_graph.json"
const TASKS_NAME = "tasks.json"
const FINDINGS_DIR = "findings"
const LAUNCHED_NAME = "launched_tasks.json"
const DRAFT_NAME = "triage_draft.json"
const REJECTED_NAME = "triage_rejected.md"
const CONFIG_REL = path.join(
  ".opencode",
  "skills",
  "code-error-hunter",
  "triage.config.json",
)

const DEFAULT_CONFIG: TriageConfig = {
  schema_version: 2,
  dedup: {
    line_window: 5,
    fuzzy_threshold: 0.7,
    fuzzy_weights: { category: 0.4, file: 0.3, lines: 0.3 },
  },
  severity_escalation: {
    blast_thresholds: {
      low_to_medium: 0.7,
      medium_to_high: 0.85,
      high_to_critical: 0.95,
    },
  },
  cross_module_clusters: {
    min_modules: 3,
  },
  scoring: {
    severity_weights: { critical: 1.0, high: 0.8, medium: 0.5, low: 0.25 },
    confidence_weights: { high: 1.0, medium: 0.7, low: 0.4 },
    weights: { severity: 0.7, blast: 0.1, confidence: 0.2 },
    arch_bonus: 1.5,
    blast_source: "betweenness",
  },
  report: {
    top_n_executive_summary: 5,
    top_n_per_category: 10,
    include_heatmap: true,
    include_coverage_gaps: true,
  },
}

async function loadConfig(root: string): Promise<TriageConfig> {
  const configPath = path.join(root, CONFIG_REL)
  try {
    const raw = await fs.readFile(configPath, "utf8")
    const parsed = JSON.parse(raw) as Partial<TriageConfig> &
      Record<string, unknown>
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      dedup: {
        ...DEFAULT_CONFIG.dedup,
        ...(parsed.dedup ?? {}),
        fuzzy_weights: {
          ...DEFAULT_CONFIG.dedup.fuzzy_weights,
          ...(parsed.dedup?.fuzzy_weights ?? {}),
        },
      },
      severity_escalation: {
        ...DEFAULT_CONFIG.severity_escalation,
        ...(parsed.severity_escalation ?? {}),
        blast_thresholds: {
          ...DEFAULT_CONFIG.severity_escalation.blast_thresholds,
          ...(parsed.severity_escalation?.blast_thresholds ?? {}),
        },
      },
      cross_module_clusters: {
        ...DEFAULT_CONFIG.cross_module_clusters,
        ...(parsed.cross_module_clusters ?? {}),
      },
      scoring: {
        ...DEFAULT_CONFIG.scoring,
        ...(parsed.scoring ?? {}),
        severity_weights: {
          ...DEFAULT_CONFIG.scoring.severity_weights,
          ...(parsed.scoring?.severity_weights ?? {}),
        },
        confidence_weights: {
          ...DEFAULT_CONFIG.scoring.confidence_weights,
          ...(parsed.scoring?.confidence_weights ?? {}),
        },
        weights: {
          ...DEFAULT_CONFIG.scoring.weights,
          ...(parsed.scoring?.weights ?? {}),
        },
      },
      report: {
        ...DEFAULT_CONFIG.report,
        ...(parsed.report ?? {}),
      },
    } as TriageConfig
  } catch {
    return DEFAULT_CONFIG
  }
}

async function readJsonFindings(
  findingsDir: string,
): Promise<{ ok: FindingInput[]; rejected: RejectedFinding[] }> {
  const ok: FindingInput[] = []
  const rejected: RejectedFinding[] = []
  let entries: string[]
  try {
    entries = await fs.readdir(findingsDir)
  } catch {
    return { ok, rejected }
  }
  for (const name of entries) {
    if (!name.endsWith(".json")) continue
    const taskId = name.replace(/\.json$/, "")
    const filePath = path.join(findingsDir, name)
    let parsed: unknown
    try {
      const text = await fs.readFile(filePath, "utf8")
      parsed = JSON.parse(text)
    } catch (e) {
      rejected.push({
        task_id: taskId,
        finding_id: "(file-level)",
        reason: `could not parse JSON: ${(e as Error).message}`,
        raw: undefined,
      })
      continue
    }
    const result = parseAndValidate(taskId, parsed)
    if (result.ok) ok.push(result.ok)
    if (result.rejected) rejected.push(...result.rejected)
  }
  return { ok, rejected }
}

export default tool({
  description:
    "Aggregate, dedupe, and rank findings from searcher subagents. Reads findings/*.json + module_graph.json + tasks.json from the current run; writes triage_draft.json (machine-readable, scored) and triage_rejected.md (debug log of dropped findings). Deterministic — no LLM is called by this tool. Run after all searchers have produced their findings files.",
  args: {},
  async execute(_args, ctx) {
    const root = await findProjectRoot(
      ctx as { worktree?: string; directory?: string },
      import.meta.url,
    )
    const { runId, runDir } = await readCurrentRunDir(root)

    const graphPath = path.join(runDir, GRAPH_NAME)
    const tasksPath = path.join(runDir, TASKS_NAME)
    const findingsDir = path.join(runDir, FINDINGS_DIR)

    try {
      await fs.access(graphPath)
    } catch {
      throw new Error(
        `Triage prerequisite missing: ${graphPath}. Run @mapper first.`,
      )
    }
    try {
      await fs.access(tasksPath)
    } catch {
      throw new Error(
        `Triage prerequisite missing: ${tasksPath}. Run @planner first.`,
      )
    }
    try {
      await fs.access(findingsDir)
    } catch {
      throw new Error(
        `Triage prerequisite missing: ${findingsDir}. No findings/*.json from searchers.`,
      )
    }

    const graph = JSON.parse(
      await fs.readFile(graphPath, "utf8"),
    ) as ModuleGraphInput
    const tasks = JSON.parse(
      await fs.readFile(tasksPath, "utf8"),
    ) as TasksJsonInput
    const config = await loadConfig(root)
    const parsedFindings = await readJsonFindings(findingsDir)
    const launchedTaskIds = await readLaunchedTaskIds(
      path.join(runDir, LAUNCHED_NAME),
    )

    if (
      parsedFindings.ok.length === 0 &&
      parsedFindings.rejected.length === 0
    ) {
      throw new Error(
        `No findings/*.json files found under ${findingsDir}. Either the searchers have not run yet, or all of them aborted before writing.`,
      )
    }

    const out = triage({
      runId,
      graph,
      tasks,
      parsedFindings,
      config,
      launchedTaskIds,
    })

    const draftPath = path.join(runDir, DRAFT_NAME)
    const rejectedPath = path.join(runDir, REJECTED_NAME)
    await fs.writeFile(draftPath, JSON.stringify(out.draft, null, 2), "utf8")
    await fs.writeFile(rejectedPath, out.rejected_md, "utf8")

    const top5 = out.draft.individual.slice(0, 5).map((f) => ({
      id: f.id,
      category: f.category,
      severity: f.severity,
      score: f.final_score,
      file: f.file,
    }))

    return JSON.stringify(
      {
        ok: true,
        run_id: runId,
        outputs: {
          triage_draft: draftPath,
          triage_rejected: rejectedPath,
        },
        stats: out.draft.stats,
        architectural: out.draft.architectural.map((a) => ({
          id: a.id,
          category: a.category,
          modules: a.scope.length,
          score: a.final_score,
        })),
        coverage_gaps: out.draft.coverage_gaps,
        out_of_scope_by_cap: out.draft.out_of_scope_by_cap.map(
          (t) => t.task_id,
        ),
        top5,
      },
      null,
      2,
    )
  },
})

/**
 * Read the orchestrator's launched_tasks.json. The expected shape is either
 * an array of task ids or an object with a `task_ids` field. If the file is
 * missing or malformed, return undefined — triage will fall back to treating
 * every planned task as launched (legacy behaviour).
 */
async function readLaunchedTaskIds(
  filePath: string,
): Promise<string[] | undefined> {
  try {
    const text = await fs.readFile(filePath, "utf8")
    const parsed = JSON.parse(text) as unknown
    if (Array.isArray(parsed)) {
      return parsed.filter((x): x is string => typeof x === "string")
    }
    if (parsed && typeof parsed === "object") {
      const ids = (parsed as { task_ids?: unknown }).task_ids
      if (Array.isArray(ids)) {
        return ids.filter((x): x is string => typeof x === "string")
      }
    }
    return undefined
  } catch {
    return undefined
  }
}
