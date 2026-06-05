// Local smoke test for the planner. Reads module_graph.json + raw_signals.json
// from .opencode/runs/<RUN_ID>/, runs the deterministic plan() function, and
// writes tasks.json + plan.md back into the same run folder. Bypasses the
// OpenCode plugin runtime so the algorithm can be exercised without a full
// agent loop.
//
// Usage:
//   node --experimental-strip-types .opencode/tool/scripts/smoke_planner.ts <RUN_ID>
//
// If RUN_ID is omitted, reads .opencode/runs/.current.

import path from "node:path"
import fs from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { plan, type ModuleGraph, type RawSignals, type PlannerConfig } from "../lib/planner.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "..", "..", "..")
const runsDir = path.join(root, ".opencode", "runs")
const configPath = path.join(
  root,
  ".opencode",
  "skills",
  "code-error-hunter",
  "planner.config.json",
)

async function readCurrentRun(): Promise<string> {
  return (await fs.readFile(path.join(runsDir, ".current"), "utf8")).trim()
}

async function loadConfig(): Promise<PlannerConfig> {
  const raw = await fs.readFile(configPath, "utf8")
  return JSON.parse(raw) as PlannerConfig
}

async function main() {
  const runId = process.argv[2] || (await readCurrentRun())
  const runDir = path.join(runsDir, runId)
  const graph = JSON.parse(
    await fs.readFile(path.join(runDir, "module_graph.json"), "utf8"),
  ) as ModuleGraph
  const signals = JSON.parse(
    await fs.readFile(path.join(runDir, "raw_signals.json"), "utf8"),
  ) as RawSignals
  const config = await loadConfig()

  const targetProjectRelative = path
    .relative(root, (graph as unknown as { project_root: string }).project_root)
    .replace(/\\/g, "/")

  const out = plan({
    runId,
    graph,
    signals,
    config,
    targetProjectRelative,
  })

  await fs.writeFile(
    path.join(runDir, "tasks.json"),
    JSON.stringify(out.tasks_json, null, 2),
    "utf8",
  )
  await fs.writeFile(path.join(runDir, "plan.md"), out.plan_md, "utf8")

  // Compact summary on stdout
  const top5 = out.tasks_json.tasks.slice(0, 5).map((t) => ({
    id: t.id,
    type: t.type,
    priority: t.priority,
  }))
  console.log(
    JSON.stringify(
      {
        run_id: runId,
        stats: out.tasks_json.stats,
        top5,
        outputs: {
          tasks: path.join(runDir, "tasks.json"),
          plan: path.join(runDir, "plan.md"),
        },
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
