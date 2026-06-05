// Pure markdown renderer for the triage report. Takes the deterministic
// triage_draft.json plus the LLM-produced triage_merges.json (optional) and
// produces report.md. Owning this in code (rather than in the triage agent's
// prompt) eliminates two failure modes we hit in practice: (a) the LLM
// silently skipping the write step after a long context, (b) drift between
// the prompt template and what the report actually contained.
//
// Pure — no I/O. Caller reads the JSON files and passes them in.

export type Severity = "critical" | "high" | "medium" | "low"

// Subset of triage_draft.json that we actually consume. Kept loose so a
// future schema bump does not break rendering.
export interface DraftIndividual {
  id: string
  category: string
  smell_hint: string | null
  confidence: "low" | "medium" | "high"
  severity: Severity
  severity_initial: Severity
  severity_escalated: boolean
  title: string
  file: string
  line_ranges: Array<[number, number]>
  symbol: string | null
  module: string | null
  evidence_bullets: string[]
  consequence: string
  blast: number
  final_score: number
  also_reported_by: Array<{ task_id: string; finding_id: string }>
}

export interface DraftArchitectural {
  id: string
  category: string
  scope: string[]
  constituents: string[]
  count: number
  severity: Severity
  blast: number
  final_score: number
  summary: string
}

export interface DraftCoverageGap {
  task_id: string
  reason: "partial-oversize" | "aborted" | "missing-file"
}

export interface DraftOutOfScope {
  task_id: string
  reason: "capped-out"
}

export interface DraftStats {
  total_input: number
  after_exact_dedup: number
  after_fuzzy_dedup: number
  architectural_clusters: number
  rejected: number
  launched_tasks: number
  by_category: Record<string, number>
  by_severity: Record<Severity, number>
  by_module_heatmap: Record<string, number>
}

export interface DraftConfig {
  report?: {
    top_n_executive_summary?: number
    top_n_per_category?: number
    include_heatmap?: boolean
    include_coverage_gaps?: boolean
  }
}

export interface TriageDraftInput {
  schema_version: number
  run_id: string
  config: DraftConfig
  stats: DraftStats
  individual: DraftIndividual[]
  architectural: DraftArchitectural[]
  coverage_gaps: DraftCoverageGap[]
  out_of_scope_by_cap: DraftOutOfScope[]
}

export interface MergeGroup {
  representative_id: string
  merged_ids: string[]
  canonical_category: string
  reason: string
}

export interface TriageMergesInput {
  schema_version: number
  run_id: string
  groups: MergeGroup[]
}

export interface RenderInput {
  runId: string
  draft: TriageDraftInput
  merges?: TriageMergesInput | null
  projectPath?: string | null
  packageName?: string | null
}

const DEFAULT_TOP_EXEC = 5
const DEFAULT_TOP_PER_CAT = 10

// ─── helpers ─────────────────────────────────────────────────────────────

function severityOrder(s: Severity): number {
  return { critical: 0, high: 1, medium: 2, low: 3 }[s]
}

function fmtLineRanges(ranges: Array<[number, number]>): string {
  if (!ranges || ranges.length === 0) return ""
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(",")
}

function fmtFileLines(f: DraftIndividual): string {
  const lines = fmtLineRanges(f.line_ranges)
  return lines ? `${f.file}:${lines}` : f.file
}

/**
 * Build the lookup that says "for any finding id, which group did it land
 * in?". Used by report sections to filter out merged twins (only the
 * representative is rendered) and to look up the canonical category.
 */
function buildMergeIndex(merges?: TriageMergesInput | null): {
  representativeOf: Map<string, string> // any merged id -> rep id
  isMergedAway: Set<string> // ids that should NOT appear standalone
  groupByRep: Map<string, MergeGroup>
  canonicalCategory: Map<string, string> // any id in a group -> canonical
} {
  const representativeOf = new Map<string, string>()
  const isMergedAway = new Set<string>()
  const groupByRep = new Map<string, MergeGroup>()
  const canonicalCategory = new Map<string, string>()
  if (!merges || !merges.groups) {
    return { representativeOf, isMergedAway, groupByRep, canonicalCategory }
  }
  for (const g of merges.groups) {
    groupByRep.set(g.representative_id, g)
    representativeOf.set(g.representative_id, g.representative_id)
    canonicalCategory.set(g.representative_id, g.canonical_category)
    for (const m of g.merged_ids) {
      if (m === g.representative_id) continue
      isMergedAway.add(m)
      representativeOf.set(m, g.representative_id)
      canonicalCategory.set(m, g.canonical_category)
    }
  }
  return { representativeOf, isMergedAway, groupByRep, canonicalCategory }
}

// ─── main ────────────────────────────────────────────────────────────────

export function renderReport(input: RenderInput): string {
  const { runId, draft, merges, projectPath, packageName } = input
  const cfg = draft.config?.report ?? {}
  const topExec = cfg.top_n_executive_summary ?? DEFAULT_TOP_EXEC
  const topPerCat = cfg.top_n_per_category ?? DEFAULT_TOP_PER_CAT
  const includeHeatmap = cfg.include_heatmap !== false
  const includeCoverage = cfg.include_coverage_gaps !== false

  const idx = buildMergeIndex(merges)

  const individualsByRep = draft.individual.filter(
    (f) => !idx.isMergedAway.has(f.id),
  )
  const mergedFindingsCount = idx.isMergedAway.size
  const mergeGroupsCount = merges?.groups?.length ?? 0
  const afterMergeCount = draft.individual.length - mergedFindingsCount

  // Recompute by_category honouring canonical categories from merges.
  const byCategoryAfter: Record<string, number> = {}
  for (const f of individualsByRep) {
    const cat = idx.canonicalCategory.get(f.id) ?? f.category
    byCategoryAfter[cat] = (byCategoryAfter[cat] ?? 0) + 1
  }

  const out: string[] = []

  // 1) Header
  out.push(`# Code health report — ${runId}`)
  out.push("")
  out.push(`> Generated by the \`code-error-hunter\` triage pipeline.`)
  out.push(`> Sources: triage_draft.json (deterministic) + triage_merges.json (LLM semantic merge).`)
  if (projectPath || packageName) {
    const parts: string[] = []
    if (projectPath) parts.push(`project: \`${projectPath}\``)
    if (packageName) parts.push(`package: \`${packageName}\``)
    out.push(`> ${parts.join("    ")}`)
  }
  out.push("")

  // 2) Counts
  out.push(`## Counts`)
  out.push("")
  out.push(`- Inputs: ${draft.stats.total_input} raw findings across ${draft.stats.launched_tasks} launched task files.`)
  out.push(`- After exact dedup: ${draft.stats.after_exact_dedup}`)
  out.push(`- After fuzzy dedup: ${draft.stats.after_fuzzy_dedup}`)
  out.push(
    `- After semantic merge: ${afterMergeCount}  (merged groups: ${mergeGroupsCount}, findings collapsed: ${mergedFindingsCount})`,
  )
  out.push(`- Architectural clusters: ${draft.stats.architectural_clusters}`)
  out.push(`- Rejected (malformed JSON): ${draft.stats.rejected}  (see triage_rejected.md)`)
  const sev = draft.stats.by_severity
  out.push(
    `- By severity: critical=${sev.critical}, high=${sev.high}, medium=${sev.medium}, low=${sev.low}`,
  )
  const catList = Object.entries(byCategoryAfter)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k, v]) => `${k}=${v}`)
    .join(", ")
  out.push(`- By category (after canonicalization): ${catList}`)
  out.push("")

  // 3) Executive summary — top-N pulled from architectural + individuals
  // (after filtering out merged-away ids), with the severity-coverage rule.
  out.push(`## Executive summary`)
  out.push("")
  if (
    individualsByRep.length === 0 &&
    draft.architectural.length === 0
  ) {
    out.push("_(no findings)_")
    out.push("")
  } else {
    const summaryItems = pickExecutiveSummary(
      individualsByRep,
      draft.architectural,
      topExec,
    )
    out.push(
      `The top ${summaryItems.length} findings by final_score, mixing individual and architectural. Merged duplicates are represented by their canonical id only.`,
    )
    out.push("")
    summaryItems.forEach((item, i) => {
      if (item.kind === "arch") {
        const a = item.value
        out.push(
          `${i + 1}. **${a.id}** — ${a.category}, severity=${a.severity}, score=${a.final_score}`,
        )
        out.push(`   ${a.summary}`)
      } else {
        const f = item.value
        const cat = idx.canonicalCategory.get(f.id) ?? f.category
        out.push(
          `${i + 1}. **${f.id}** — ${cat}, severity=${f.severity}, score=${f.final_score}`,
        )
        out.push(`   ${f.consequence}`)
      }
    })
    out.push("")
  }

  // 4) Architectural findings
  out.push(`## Architectural findings`)
  out.push("")
  if (draft.architectural.length === 0) {
    out.push("_(none)_")
    out.push("")
  } else {
    const sorted = [...draft.architectural].sort(
      (a, b) => b.final_score - a.final_score || a.id.localeCompare(b.id),
    )
    for (const a of sorted) {
      out.push(`### ${a.id} — ${a.category} across ${a.scope.length} modules`)
      out.push("")
      out.push(
        `- **Severity**: ${a.severity}      **Blast**: ${a.blast}      **Score**: ${a.final_score}`,
      )
      out.push(`- **Scope**: ${a.scope.join(", ")}`)
      out.push(`- **Constituents**: ${a.constituents.join(", ")}`)
      out.push(`- **Summary**: ${a.summary}`)
      out.push("")
    }
  }

  // 5) By category (canonical)
  out.push(`## By category`)
  out.push("")
  if (individualsByRep.length === 0) {
    out.push("_(none)_")
    out.push("")
  } else {
    // Group by canonical category, keep order by group score desc.
    const groups = new Map<string, DraftIndividual[]>()
    for (const f of individualsByRep) {
      const cat = idx.canonicalCategory.get(f.id) ?? f.category
      if (!groups.has(cat)) groups.set(cat, [])
      groups.get(cat)!.push(f)
    }
    const orderedCats = [...groups.entries()].sort((a, b) => {
      const maxA = Math.max(...a[1].map((f) => f.final_score))
      const maxB = Math.max(...b[1].map((f) => f.final_score))
      return maxB - maxA || a[0].localeCompare(b[0])
    })
    for (const [cat, items] of orderedCats) {
      items.sort(
        (a, b) =>
          b.final_score - a.final_score || a.id.localeCompare(b.id),
      )
      out.push(`### ${cat} (${items.length} findings)`)
      out.push("")
      const shown = items.slice(0, topPerCat)
      for (const f of shown) {
        for (const line of formatFindingBlock(f, idx, draft)) {
          out.push(line)
        }
      }
      if (items.length > topPerCat) {
        out.push(
          `_(+${items.length - topPerCat} more findings in this category — see triage_draft.json)_`,
        )
        out.push("")
      }
    }
  }

  // 6) Module heatmap
  if (includeHeatmap) {
    out.push(`## Module heatmap`)
    out.push("")
    const entries = Object.entries(draft.stats.by_module_heatmap).sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    )
    if (entries.length === 0) {
      out.push("_(none)_")
    } else {
      out.push(`| Module | findings |`)
      out.push(`|---|---|`)
      for (const [m, c] of entries) {
        out.push(`| ${m} | ${c} |`)
      }
    }
    out.push("")
  }

  // 7) Naming variations (only if non-empty)
  if (mergeGroupsCount > 0) {
    out.push(`## Naming variations`)
    out.push("")
    out.push(
      `The following findings describe the same defect under different category names. Listed by representative.`,
    )
    out.push("")
    const draftById = new Map(draft.individual.map((f) => [f.id, f]))
    const groupsSorted = [...(merges!.groups ?? [])].sort((a, b) => {
      const sa = draftById.get(a.representative_id)?.final_score ?? 0
      const sb = draftById.get(b.representative_id)?.final_score ?? 0
      return sb - sa || a.representative_id.localeCompare(b.representative_id)
    })
    for (const g of groupsSorted) {
      const others = g.merged_ids
        .filter((id) => id !== g.representative_id)
        .map((id) => {
          const cat = draftById.get(id)?.category ?? "unknown"
          return `${id} (\`${cat}\`)`
        })
        .join(", ")
      out.push(
        `- **${g.representative_id}** (canonical: \`${g.canonical_category}\`) — also reported as ${others}`,
      )
      if (g.reason) {
        out.push(`  - _reason_: ${g.reason}`)
      }
    }
    out.push("")
  }

  // 8) Coverage gaps
  if (includeCoverage) {
    out.push(`## Coverage gaps`)
    out.push("")
    if (draft.coverage_gaps.length === 0) {
      out.push("_(none)_")
    } else {
      out.push(
        `The following launched tasks did not contribute to triage results. Re-running them with a higher context budget or finer sharding may surface additional findings:`,
      )
      out.push("")
      for (const g of draft.coverage_gaps) {
        const reasonText =
          g.reason === "partial-oversize"
            ? "partial-oversize (searcher hit context limit)"
            : g.reason === "missing-file"
              ? "missing-file (searcher launched but never wrote findings/<task_id>.json)"
              : "aborted (searcher reported an error)"
        out.push(`- **${g.task_id}** — ${reasonText}`)
      }
    }
    out.push("")
  }

  // 9) Out of scope
  if (draft.out_of_scope_by_cap.length > 0) {
    out.push(`## Out of scope (cap)`)
    out.push("")
    out.push(
      `The orchestrator's cap chose not to launch searchers for these planner-produced tasks. They are not failures — re-run with a higher cap (or \`--no-cap\`) to include them.`,
    )
    out.push("")
    for (const t of draft.out_of_scope_by_cap) {
      out.push(`- **${t.task_id}** — ${t.reason}`)
    }
    out.push("")
  }

  return out.join("\n")
}

// ─── helpers (continued) ─────────────────────────────────────────────────

/**
 * Render a single finding as a full markdown sub-section. The compact
 * "single bullet line" format we tried first (- I-NNN sev=… file:line — title)
 * was hard to read for users — they had to bounce to triage_draft.json for
 * the actual evidence. The expanded block keeps everything in one place.
 *
 * Group merges (`also reported as I-XXX`) are surfaced at the bottom so
 * a reviewer can audit the canonicalization decision.
 */
function formatFindingBlock(
  f: DraftIndividual,
  idx: ReturnType<typeof buildMergeIndex>,
  draft: TriageDraftInput,
): string[] {
  const lines: string[] = []
  const fileLines = fmtFileLines(f)
  const escalated = f.severity_escalated ? "  [escalated]" : ""

  lines.push(`#### ${f.id} — ${f.title}${escalated}`)
  lines.push("")
  lines.push(`- **File**: \`${fileLines}\``)
  if (f.symbol) lines.push(`- **Symbol**: \`${f.symbol}\``)
  if (f.module) lines.push(`- **Module**: \`${f.module}\``)
  const sevLine = f.severity_escalated
    ? `- **Severity**: ${f.severity} (escalated from ${f.severity_initial})`
    : `- **Severity**: ${f.severity}`
  lines.push(sevLine)
  lines.push(`- **Confidence**: ${f.confidence}`)
  lines.push(`- **Score**: ${f.final_score}  (blast: ${f.blast})`)
  if (f.evidence_bullets && f.evidence_bullets.length > 0) {
    lines.push(`- **Evidence**:`)
    for (const ev of f.evidence_bullets) {
      lines.push(`  - ${ev}`)
    }
  }
  if (f.consequence) {
    lines.push(`- **Consequence**: ${f.consequence}`)
  }

  const group = idx.groupByRep.get(f.id)
  const alsoIds = group ? group.merged_ids.filter((m) => m !== f.id) : []
  if (alsoIds.length > 0) {
    const draftById = new Map(draft.individual.map((x) => [x.id, x]))
    const labelled = alsoIds.map((id) => {
      const c = draftById.get(id)?.category ?? "unknown"
      return `${id} (\`${c}\`)`
    })
    lines.push(`- **Also reported as**: ${labelled.join(", ")}`)
  }
  lines.push("")
  return lines
}

type ExecItem =
  | { kind: "arch"; value: DraftArchitectural; score: number }
  | { kind: "ind"; value: DraftIndividual; score: number }

/**
 * Pick the executive-summary slate. Default behaviour: top-N by final_score,
 * mixing architectural and individual. Then the severity-coverage rule
 * promotes the highest-scoring rep of any non-empty severity bucket that
 * isn't represented in the slate.
 *
 * Constraints:
 *  - Architectural items earned their slot via arch_bonus and are kept.
 *  - Promotions never replace an architectural slot.
 *  - Promotions never replace a slot that itself was promoted in this pass
 *    (avoids the bug where a low-severity promote evicts a medium-severity
 *    promote we just inserted).
 *  - We promote from highest priority (critical) to lowest (low), so the
 *    important misses fill the slate first.
 *
 * If the slate isn't big enough to cover every missing severity, the lowest
 * priority misses simply won't appear in the executive summary — that is
 * fine, the user can scroll to "By category" for the long tail.
 */
function pickExecutiveSummary(
  individuals: DraftIndividual[],
  architectural: DraftArchitectural[],
  topN: number,
): ExecItem[] {
  const all: ExecItem[] = [
    ...architectural.map(
      (a): ExecItem => ({ kind: "arch", value: a, score: a.final_score }),
    ),
    ...individuals.map(
      (f): ExecItem => ({ kind: "ind", value: f, score: f.final_score }),
    ),
  ]
  all.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return a.value.id.localeCompare(b.value.id)
  })
  const slate: ExecItem[] = all.slice(0, topN)
  // Track which slate slots have been promoted in this pass so we never
  // evict a fresh promote with another promote.
  const promotedSlots = new Set<number>()
  const presentInSlate = new Set<Severity>()
  for (const it of slate) presentInSlate.add(it.value.severity)

  // For lookup of the highest-scored individual of a given severity. The
  // input list is already sorted by score desc.
  const candidatesBySev = (sev: Severity): DraftIndividual | undefined =>
    individuals.find((f) => f.severity === sev)
  const sevPresentInDataset = (sev: Severity) =>
    individuals.some((f) => f.severity === sev)

  const ordered: Severity[] = ["critical", "high", "medium", "low"]
  for (const sev of ordered) {
    if (presentInSlate.has(sev)) continue
    if (!sevPresentInDataset(sev)) continue
    const cand = candidatesBySev(sev)
    if (!cand) continue
    // Find a drop slot:
    //   1. not architectural,
    //   2. not promoted in this pass,
    //   3. with the lowest severity priority (drop low before drop medium).
    // Score is a tiebreaker.
    let dropIdx = -1
    for (let i = 0; i < slate.length; i++) {
      const it = slate[i]
      if (it.kind === "arch") continue
      if (promotedSlots.has(i)) continue
      if (dropIdx === -1) {
        dropIdx = i
        continue
      }
      const cur = slate[dropIdx]
      const ord = (x: ExecItem) =>
        x.kind === "ind" ? severityOrder(x.value.severity) : -1
      if (ord(it) > ord(cur)) dropIdx = i
      else if (ord(it) === ord(cur) && it.score < cur.score) dropIdx = i
    }
    if (dropIdx === -1) break // can't promote further — slate is all arch
    slate[dropIdx] = {
      kind: "ind",
      value: cand,
      score: cand.final_score,
    }
    promotedSlots.add(dropIdx)
    presentInSlate.add(sev)
  }

  // Final stable sort by score desc, id asc.
  slate.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    return a.value.id.localeCompare(b.value.id)
  })
  return slate
}
