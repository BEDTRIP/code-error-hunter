import { tool } from "@opencode-ai/plugin"
import path from "node:path"
import fs from "node:fs/promises"
import { findProjectRoot, readCurrentRunDir } from "./lib/root.ts"
import {
  rescore,
  DEFAULT_RESCORE_CONFIG,
  type BriefInput,
  type RescoreConfig,
  type TasksJsonInput,
} from "./lib/rescore.ts"

const TASKS_NAME = "tasks.json"
const PLAN_NAME = "plan.md"
const BRIEFS_DIR = "briefs"
const CONFIG_REL = path.join(
  ".opencode",
  "skills",
  "code-error-hunter",
  "rescore.config.json",
)

async function loadConfig(root: string): Promise<RescoreConfig> {
  const configPath = path.join(root, CONFIG_REL)
  try {
    const raw = await fs.readFile(configPath, "utf8")
    const parsed = JSON.parse(raw) as Partial<RescoreConfig> &
      Record<string, unknown>
    return {
      ...DEFAULT_RESCORE_CONFIG,
      ...parsed,
      smell_weights: filterNumericMap({
        ...DEFAULT_RESCORE_CONFIG.smell_weights,
        ...(typeof parsed.smell_weights === "object" && parsed.smell_weights
          ? (parsed.smell_weights as Record<string, unknown>)
          : {}),
      }),
    } as RescoreConfig
  } catch {
    return DEFAULT_RESCORE_CONFIG
  }
}

/**
 * Drop documentation keys (anything that doesn't have a number value), so the
 * `_doc_*` prose strings in the JSON config don't pollute smell_weights.
 */
function filterNumericMap(
  raw: Record<string, unknown>,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number") out[k] = v
  }
  return out
}

async function readBriefs(
  briefsDir: string,
): Promise<Record<string, BriefInput | undefined>> {
  const out: Record<string, BriefInput | undefined> = {}
  let entries: string[]
  try {
    entries = await fs.readdir(briefsDir)
  } catch {
    return out
  }
  for (const name of entries) {
    if (!name.endsWith(".json")) continue
    const taskId = name.replace(/\.json$/, "")
    const filePath = path.join(briefsDir, name)
    try {
      const text = await fs.readFile(filePath, "utf8")
      const parsed = JSON.parse(text) as BriefInput
      // The brief file's task_id is authoritative; the filename is just a
      // hint. If they disagree, trust the file content but key by the
      // filename so the lookup matches what the planner produced.
      out[taskId] = parsed
    } catch {
      out[taskId] = undefined
    }
  }
  return out
}

export default tool({
  description:
    "Rescore tasks after the planner-scout has enriched briefs. Reads tasks.json + briefs/*.json from the current run, applies scout_boost from each brief's scout_observations[].smell_hint, and rewrites tasks.json + plan.md with the new priority order. Deterministic — no LLM. Run AFTER plan_tasks (which seeds briefs and base priority) AND after planner-scout (which fills scout_observations). Re-running is safe: base_priority is preserved, boost is recomputed.",
  args: {},
  async execute(_args, ctx) {
    const root = await findProjectRoot(
      ctx as { worktree?: string; directory?: string },
      import.meta.url,
    )
    const { runId, runDir } = await readCurrentRunDir(root)

    const tasksPath = path.join(runDir, TASKS_NAME)
    const planPath = path.join(runDir, PLAN_NAME)
    const briefsDir = path.join(runDir, BRIEFS_DIR)

    try {
      await fs.access(tasksPath)
    } catch {
      throw new Error(
        `Rescore prerequisite missing: ${tasksPath}. Run @planner first (the deterministic plan_tasks tool produces tasks.json).`,
      )
    }
    try {
      await fs.access(briefsDir)
    } catch {
      throw new Error(
        `Rescore prerequisite missing: ${briefsDir}. Run @planner first (briefs/<task_id>.json files come from plan_tasks + planner-scout).`,
      )
    }

    const tasksJson = JSON.parse(
      await fs.readFile(tasksPath, "utf8"),
    ) as TasksJsonInput
    const briefs = await readBriefs(briefsDir)
    const config = await loadConfig(root)

    const result = rescore({
      runId,
      tasksJson,
      briefsByTaskId: briefs,
      config,
    })

    await fs.writeFile(
      tasksPath,
      JSON.stringify(result.tasks_json, null, 2),
      "utf8",
    )
    await fs.writeFile(planPath, result.plan_md, "utf8")

    const top5 = result.tasks_json.tasks.slice(0, 5).map((t) => ({
      id: t.id,
      priority: t.priority,
      base_priority: t.base_priority,
      scout_boost: t.scout_boost,
      scout_observations: t.scout_observations_count,
      rank_change:
        t.rank_before === t.rank_after
          ? null
          : `${t.rank_before}→${t.rank_after}`,
    }))

    return JSON.stringify(
      {
        ok: true,
        run_id: runId,
        outputs: {
          tasks: tasksPath,
          plan: planPath,
        },
        stats: result.stats,
        top5,
      },
      null,
      2,
    )
  },
})
