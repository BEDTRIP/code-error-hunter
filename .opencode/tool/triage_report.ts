import { tool } from "@opencode-ai/plugin"
import path from "node:path"
import fs from "node:fs/promises"
import { findProjectRoot, readCurrentRunDir } from "./lib/root.ts"
import {
  renderReport,
  type TriageDraftInput,
  type TriageMergesInput,
} from "./lib/render_report.ts"

const DRAFT_NAME = "triage_draft.json"
const MERGES_NAME = "triage_merges.json"
const REPORT_NAME = "report.md"

export default tool({
  description:
    "Render the human-readable report.md from the deterministic triage_draft.json plus the LLM-produced triage_merges.json. The merge file is optional — if missing, the report is rendered with no semantic-merge collapses. This tool exists so the triage subagent only writes the small JSON of merge groups; it does NOT have to author a 30 KB markdown document under context pressure (that has historically been our biggest reliability issue). Run after the triage subagent has had a chance to write triage_merges.json.",
  args: {},
  async execute(_args, ctx) {
    const root = await findProjectRoot(
      ctx as { worktree?: string; directory?: string },
      import.meta.url,
    )
    const { runId, runDir } = await readCurrentRunDir(root)

    const draftPath = path.join(runDir, DRAFT_NAME)
    const mergesPath = path.join(runDir, MERGES_NAME)
    const reportPath = path.join(runDir, REPORT_NAME)

    let draftRaw: string
    try {
      draftRaw = await fs.readFile(draftPath, "utf8")
    } catch {
      throw new Error(
        `triage_report: ${draftPath} not found. Run triage_findings first.`,
      )
    }
    const draft = JSON.parse(draftRaw) as TriageDraftInput

    let merges: TriageMergesInput | null = null
    let mergesPresent = false
    try {
      const mergesRaw = await fs.readFile(mergesPath, "utf8")
      const parsed = JSON.parse(mergesRaw) as Partial<TriageMergesInput>
      // Be permissive — only require `groups` to be an array.
      if (Array.isArray(parsed.groups)) {
        merges = {
          schema_version: parsed.schema_version ?? 1,
          run_id: parsed.run_id ?? runId,
          groups: parsed.groups,
        }
        mergesPresent = true
      }
    } catch {
      // No merges file. Report still renders; "After semantic merge" line
      // shows zero merged groups.
    }

    const md = renderReport({
      runId,
      draft,
      merges,
      projectPath: null,
      packageName: null,
    })
    await fs.writeFile(reportPath, md, "utf8")

    const mergeGroups = merges?.groups?.length ?? 0
    const mergedFindings = (merges?.groups ?? []).reduce(
      (acc, g) => acc + (g.merged_ids?.length ?? 0),
      0,
    )
    const afterSemanticMerge = draft.individual.length - mergedFindings

    return JSON.stringify(
      {
        ok: true,
        run_id: runId,
        outputs: {
          report: reportPath,
        },
        inputs: {
          draft: draftPath,
          merges_used: mergesPresent ? mergesPath : null,
        },
        stats: {
          individual: draft.individual.length,
          architectural: draft.architectural.length,
          merge_groups: mergeGroups,
          merged_findings: mergedFindings,
          after_semantic_merge: afterSemanticMerge,
          coverage_gaps: draft.coverage_gaps.length,
          out_of_scope_by_cap: draft.out_of_scope_by_cap.length,
        },
      },
      null,
      2,
    )
  },
})
