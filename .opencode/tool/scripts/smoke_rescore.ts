// Local smoke driver for the rescore tool. Reads tasks.json + briefs/*.json
// from .opencode/runs/<RUN_ID>/, runs the deterministic rescore() function,
// and writes tasks.json + plan.md back into the same run folder. Bypasses
// the OpenCode plugin runtime so the algorithm can be exercised without a
// full agent loop.
//
// Usage:
//   node --experimental-strip-types .opencode/tool/scripts/smoke_rescore.ts <RUN_ID>
//
// If RUN_ID is omitted, reads .opencode/runs/.current.

import path from "node:path"
import fs from "node:fs/promises"
import { fileURLToPath } from "node:url"
import {
  rescore,
  DEFAULT_RESCORE_CONFIG,
  type BriefInput,
  type RescoreConfig,
  type TasksJsonInput,
} from "../lib/rescore.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "..", "..", "..")
const runsDir = path.join(root, ".opencode", "runs")
const configPath = path.join(
  root,
  ".opencode",
  "skills",
  "code-error-hunter",
  "rescore.config.json",
)

async function readCurrentRun(): Promise<string> {
  return (await fs.readFile(path.join(runsDir, ".current"), "utf8")).trim()
}

function filterNumericMap(
  raw: Record<string, unknown>,
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "number") out[k] = v
  }
  return out
}

async function loadConfig(): Promise<RescoreConfig> {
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
      out[taskId] = JSON.parse(text) as BriefInput
    } catch {
      out[taskId] = undefined
    }
  }
  return out
}

async function main() {
  const runId = process.argv[2] || (await readCurrentRun())
  const runDir = path.join(runsDir, runId)

  const tasksJson = JSON.parse(
    await fs.readFile(path.join(runDir, "tasks.json"), "utf8"),
  ) as TasksJsonInput
  const briefs = await readBriefs(path.join(runDir, "briefs"))
  const config = await loadConfig()

  const result = rescore({
    runId,
    tasksJson,
    briefsByTaskId: briefs,
    config,
  })

  await fs.writeFile(
    path.join(runDir, "tasks.json"),
    JSON.stringify(result.tasks_json, null, 2),
    "utf8",
  )
  await fs.writeFile(path.join(runDir, "plan.md"), result.plan_md, "utf8")

  const top10 = result.tasks_json.tasks.slice(0, 10).map((t) => ({
    id: t.id,
    priority: t.priority,
    base: t.base_priority,
    boost: t.scout_boost,
    obs: t.scout_observations_count,
    move:
      t.rank_before === t.rank_after
        ? "—"
        : `${t.rank_before}→${t.rank_after}`,
  }))

  console.log(
    JSON.stringify(
      {
        run_id: runId,
        stats: result.stats,
        top10,
      },
      null,
      2,
    ),
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
