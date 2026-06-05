// Local smoke driver for the triage_report tool. Reads triage_draft.json and
// (optionally) triage_merges.json from .opencode/runs/<RUN_ID>/, calls the
// pure renderReport, and writes report.md into the same folder. Bypasses the
// OpenCode plugin runtime so the rendering can be exercised end-to-end
// without spinning a full agent.
//
// Usage:
//   node --experimental-strip-types .opencode/tool/scripts/smoke_triage_report.ts <RUN_ID>
//
// If RUN_ID is omitted, reads .opencode/runs/.current.

import path from "node:path"
import fs from "node:fs/promises"
import { fileURLToPath } from "node:url"
import {
  renderReport,
  type TriageDraftInput,
  type TriageMergesInput,
} from "../lib/render_report.ts"

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, "..", "..", "..")
const runsDir = path.join(root, ".opencode", "runs")

async function readCurrent(): Promise<string> {
  return (await fs.readFile(path.join(runsDir, ".current"), "utf8")).trim()
}

async function readMerges(
  runDir: string,
): Promise<TriageMergesInput | null> {
  try {
    const text = await fs.readFile(
      path.join(runDir, "triage_merges.json"),
      "utf8",
    )
    const parsed = JSON.parse(text) as Partial<TriageMergesInput>
    if (!Array.isArray(parsed.groups)) return null
    return {
      schema_version: parsed.schema_version ?? 1,
      run_id: parsed.run_id ?? "(unknown)",
      groups: parsed.groups,
    }
  } catch {
    return null
  }
}

async function main() {
  const runId = process.argv[2] || (await readCurrent())
  const runDir = path.join(runsDir, runId)

  const draft = JSON.parse(
    await fs.readFile(path.join(runDir, "triage_draft.json"), "utf8"),
  ) as TriageDraftInput
  const merges = await readMerges(runDir)

  const md = renderReport({
    runId,
    draft,
    merges,
    projectPath: null,
    packageName: null,
  })

  const reportPath = path.join(runDir, "report.md")
  await fs.writeFile(reportPath, md, "utf8")

  console.log(
    JSON.stringify(
      {
        run_id: runId,
        wrote: reportPath,
        bytes: md.length,
        merge_groups: merges?.groups?.length ?? 0,
        merged_findings: (merges?.groups ?? []).reduce(
          (acc, g) => acc + (g.merged_ids?.length ?? 0),
          0,
        ),
        individual: draft.individual.length,
        architectural: draft.architectural.length,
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
