// Local smoke driver for the triage tool. Reads module_graph.json + tasks.json
// + findings/*.json from .opencode/runs/<RUN_ID>/, runs the deterministic
// triage() function, and writes triage_draft.json + triage_rejected.md back
// into the same run folder. Bypasses the OpenCode plugin runtime so the
// algorithm can be exercised without a full agent loop.
//
// Usage:
//   node --experimental-strip-types .opencode/tool/scripts/smoke_triage.ts <RUN_ID>
//
// If RUN_ID is omitted, reads .opencode/runs/.current.

import path from "node:path"
import fs from "node:fs/promises"
import { fileURLToPath } from "node:url"
import {
  triage,
  parseAndValidate,
  type ModuleGraphInput,
  type TasksJsonInput,
  type TriageConfig,
  type FindingInput,
  type RejectedFinding,
} from "../lib/triage.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "..", "..", "..")
const runsDir = path.join(root, ".opencode", "runs")
const configPath = path.join(
  root,
  ".opencode",
  "skills",
  "code-error-hunter",
  "triage.config.json",
)

async function readCurrentRun(): Promise<string> {
  return (await fs.readFile(path.join(runsDir, ".current"), "utf8")).trim()
}

async function loadConfig(): Promise<TriageConfig> {
  const raw = await fs.readFile(configPath, "utf8")
  return JSON.parse(raw) as TriageConfig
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
      parsed = JSON.parse(await fs.readFile(filePath, "utf8"))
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

async function main() {
  const runId = process.argv[2] || (await readCurrentRun())
  const runDir = path.join(runsDir, runId)
  const graph = JSON.parse(
    await fs.readFile(path.join(runDir, "module_graph.json"), "utf8"),
  ) as ModuleGraphInput
  const tasks = JSON.parse(
    await fs.readFile(path.join(runDir, "tasks.json"), "utf8"),
  ) as TasksJsonInput
  const config = await loadConfig()
  const parsed = await readJsonFindings(path.join(runDir, "findings"))

  const launchedTaskIds = await readLaunchedTaskIds(
    path.join(runDir, "launched_tasks.json"),
  )

  const out = triage({
    runId,
    graph,
    tasks,
    parsedFindings: parsed,
    config,
    launchedTaskIds,
  })

  await fs.writeFile(
    path.join(runDir, "triage_draft.json"),
    JSON.stringify(out.draft, null, 2),
    "utf8",
  )
  await fs.writeFile(
    path.join(runDir, "triage_rejected.md"),
    out.rejected_md,
    "utf8",
  )

  console.log(
    JSON.stringify(
      {
        run_id: runId,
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
        top5: out.draft.individual.slice(0, 5).map((f) => ({
          id: f.id,
          category: f.category,
          severity: f.severity,
          score: f.final_score,
          file: f.file,
        })),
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
