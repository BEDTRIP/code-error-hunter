// Pure triage logic — no IO. Takes parsed inputs (graph, tasks, parsed
// findings JSONs, config) and produces a TriageDraft + the list of rejected
// findings with reasons. Kept separate from triage_findings.ts so the
// algorithm is testable without setting up a run folder.
//
// Pipeline (deterministic, no LLM):
//
//   1. Parse + validate findings/<task_id>.json files.
//   2. Map every searcher item into an IndividualFinding, attaching the
//      searcher's `severity_initial` verbatim and the owning `module`.
//   3. Exact dedup: bucket by (category, file, line_window, symbol).
//   4. Fuzzy dedup: pair-wise, same category, evidence overlap > threshold.
//   5. Compute blast for each individual from graph metrics; escalate
//      severity via blast thresholds; compute final_score.
//   6. Auto-cluster cross-module: any category seen in >= min_modules
//      distinct modules becomes one ArchitecturalFinding.
//   7. Coverage gaps from status / missing files.

// ─── input types ────────────────────────────────────────────────────────

export interface FindingInput {
  task_id: string
  type: "module" | "boundary"
  status: "complete" | "partial-oversize" | "aborted"
  findings: FindingInputItem[]
}

/**
 * One finding emitted by the searcher. Open-vocabulary `category`,
 * mandatory `consequence` and `initial_severity` are the searcher's contract.
 */
export interface FindingInputItem {
  id: string
  /** Open-vocabulary lower-kebab-case category, e.g. "long-method". */
  category: string
  /** Optional pointer into patterns/python-pitfalls.md (A1-A8 / B1-B24). */
  smell_hint?: string
  confidence: "low" | "medium" | "high"
  /** Required: searcher's local severity assessment, before blast escalation. */
  severity_initial: Severity
  title: string
  file: string
  line_ranges: number[][]
  symbol: string | null
  evidence_bullets: string[]
  /** Required: what concretely could go wrong if this is left as-is. */
  consequence: string
  /** Optional traceability into the searcher's hypothesis log. */
  hypothesis_ids?: string[]
}

export interface ModuleMetricsInput {
  in_degree: number
  out_degree: number
  betweenness?: number
  role: string
  transitive_in_degree?: number
  transitive_out_degree?: number
}

export interface ModuleGraphInput {
  schema_version: number
  module_count: number
  metrics: Record<string, ModuleMetricsInput>
}

export interface TaskInput {
  id: string
  type: "module" | "boundary"
  primary_module?: string
  modules?: string[]
}

export interface TasksJsonInput {
  tasks: TaskInput[]
  stats: {
    total_tasks: number
    module_tasks: number
    boundary_tasks: number
  }
}

// ─── config types ───────────────────────────────────────────────────────

export type Severity = "critical" | "high" | "medium" | "low"

export interface TriageConfig {
  schema_version: number
  dedup: {
    /** Round line ranges to multiples of this when computing the exact key. */
    line_window: number
    fuzzy_threshold: number
    fuzzy_weights: { category: number; file: number; lines: number }
  }
  severity_escalation: {
    /**
     * Blast (in [0, 1]) thresholds at which the searcher's severity is bumped
     * one level. Critical never escalates further. The searcher's `low` only
     * promotes if `low_to_medium` is met; etc.
     */
    blast_thresholds: {
      low_to_medium: number
      medium_to_high: number
      high_to_critical: number
    }
  }
  cross_module_clusters: {
    /** Min number of distinct modules sharing a category to spawn A-NN. */
    min_modules: number
  }
  scoring: {
    severity_weights: Record<Severity, number>
    confidence_weights: Record<"low" | "medium" | "high", number>
    weights: { severity: number; blast: number; confidence: number }
    /** Multiplicative bonus applied to architectural cluster scores. */
    arch_bonus: number
    /** Field name on metrics[m] used to compute blast (e.g. "transitive_in_degree"). */
    blast_source: string
  }
  report: {
    top_n_executive_summary: number
    top_n_per_category: number
    include_heatmap: boolean
    include_coverage_gaps: boolean
  }
}

// ─── output types ───────────────────────────────────────────────────────

export interface IndividualFinding {
  id: string // canonical id, e.g. "I-001"
  source_finding_ids: string[] // task_id::F1 originals (after dedup)
  task_ids: string[] // task ids that reported it (>=1 after dedup)
  category: string
  smell_hint: string | null
  confidence: "low" | "medium" | "high"
  severity_initial: Severity // verbatim from the searcher
  severity: Severity // post blast escalation; what triage settles on
  severity_escalated: boolean
  title: string
  file: string
  line_ranges: number[][]
  symbol: string | null
  module: string | null
  evidence_bullets: string[]
  consequence: string | null
  blast: number // normalized [0, 1]
  final_score: number
  also_reported_by: { task_id: string; finding_id: string; confidence: string }[]
  hypothesis_ids: string[]
}

export interface ArchitecturalFinding {
  id: string // "A-001"
  category: string
  scope: string[] // module ids
  constituents: string[] // canonical individual ids "I-NNN"
  count: number
  severity: Severity
  blast: number
  final_score: number
  summary: string // deterministic one-line summary
}

export interface RejectedFinding {
  task_id: string
  finding_id: string
  reason: string
  raw: unknown
}

export interface CoverageGap {
  task_id: string
  reason: "partial-oversize" | "aborted" | "missing-file"
}

/**
 * Tasks that the planner produced but the orchestrator chose not to launch
 * (typically because of a top-N cap in the slash-command). They are NOT
 * coverage gaps — no searcher was ever asked to look at them. They are kept
 * separate so the report can suggest re-running without the cap if needed.
 */
export interface OutOfScopeTask {
  task_id: string
  reason: "capped-out"
}

export interface TriageDraft {
  schema_version: 2
  run_id: string
  source_artifacts: {
    module_graph: string
    tasks: string
    findings_dir: string
  }
  config: TriageConfig
  stats: {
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
  individual: IndividualFinding[]
  architectural: ArchitecturalFinding[]
  coverage_gaps: CoverageGap[]
  out_of_scope_by_cap: OutOfScopeTask[]
}

export interface TriageInput {
  runId: string
  graph: ModuleGraphInput
  tasks: TasksJsonInput
  parsedFindings: { ok: FindingInput[]; rejected: RejectedFinding[] }
  config: TriageConfig
  /**
   * Optional list of task ids the orchestrator actually launched searchers
   * for. When provided, coverage_gaps is computed against this set (so missing
   * findings inside the launched set really are failures), and tasks present
   * in tasks.json but absent from this list are placed in `out_of_scope_by_cap`
   * — they were never even attempted, typically because of a top-N cap in the
   * slash-command. When omitted, every task in `tasks.json` is treated as
   * launched (legacy behaviour).
   */
  launchedTaskIds?: string[]
}

export interface TriageOutput {
  draft: TriageDraft
  rejected_md: string
}

// ─── helpers ───────────────────────────────────────────────────────────

const SEVERITY_ORDER: Severity[] = ["low", "medium", "high", "critical"]
const CONFIDENCE_ORDER = ["low", "medium", "high"] as const

function escalateSeverity(a: Severity, b: Severity): Severity {
  return SEVERITY_ORDER[
    Math.max(SEVERITY_ORDER.indexOf(a), SEVERITY_ORDER.indexOf(b))
  ]
}

function maxConfidence(
  a: "low" | "medium" | "high",
  b: "low" | "medium" | "high",
): "low" | "medium" | "high" {
  return CONFIDENCE_ORDER[
    Math.max(CONFIDENCE_ORDER.indexOf(a), CONFIDENCE_ORDER.indexOf(b))
  ]
}

function normalizeLineWindow(line_ranges: number[][], window: number): string {
  const norm = line_ranges
    .map(([a, b]) => {
      const lo = Math.floor(a / window) * window
      const hi = Math.ceil(b / window) * window
      return [lo, hi] as [number, number]
    })
    .sort((p, q) => p[0] - q[0] || p[1] - q[1])
  return norm.map(([a, b]) => `${a}-${b}`).join(",")
}

function taskFingerprintToModule(
  taskId: string,
  tasks: TasksJsonInput,
): string | null {
  const t = tasks.tasks.find((x) => x.id === taskId)
  if (!t) return null
  if (t.type === "module") return t.primary_module ?? null
  return null
}

function buildExactKey(
  f: IndividualFinding,
  config: TriageConfig,
): string {
  // Single dedup strategy for every category. Two findings in the same file,
  // same category, same symbol, with line ranges that round into the same
  // window, are considered the same finding.
  const window = config.dedup.line_window
  return [
    f.category,
    f.file,
    f.symbol ?? "",
    normalizeLineWindow(f.line_ranges, window),
  ].join("§")
}

function lineOverlapJaccard(a: number[][], b: number[][]): number {
  const aSet = new Set<number>()
  for (const [lo, hi] of a) {
    for (let i = lo; i <= hi; i += 1) aSet.add(i)
  }
  const bSet = new Set<number>()
  for (const [lo, hi] of b) {
    for (let i = lo; i <= hi; i += 1) bSet.add(i)
  }
  if (aSet.size === 0 && bSet.size === 0) return 0
  let inter = 0
  for (const x of aSet) if (bSet.has(x)) inter += 1
  const union = aSet.size + bSet.size - inter
  return union === 0 ? 0 : inter / union
}

function fuzzySimilarity(
  a: IndividualFinding,
  b: IndividualFinding,
  config: TriageConfig,
): number {
  const w = config.dedup.fuzzy_weights
  const sameCategory = a.category === b.category ? 1 : 0
  const sameFile = a.file === b.file ? 1 : 0
  const aHasLines = a.line_ranges.length > 0
  const bHasLines = b.line_ranges.length > 0
  const lineOverlap =
    aHasLines && bHasLines
      ? lineOverlapJaccard(a.line_ranges, b.line_ranges)
      : 0
  // Hard gate: if both findings have concrete line ranges and they don't
  // overlap at all, they refer to different code — don't merge them even if
  // category + file would otherwise sum above the threshold.
  if (sameFile === 1 && aHasLines && bHasLines && lineOverlap === 0) {
    return 0
  }
  return w.category * sameCategory + w.file * sameFile + w.lines * lineOverlap
}

function blastFor(
  module: string | null,
  graph: ModuleGraphInput,
  config: TriageConfig,
  maxBlast: number,
): number {
  if (!module || maxBlast === 0) return 0
  const m = graph.metrics[module]
  if (!m) return 0
  const field = config.scoring.blast_source as keyof ModuleMetricsInput
  const raw = (m[field] as number | undefined) ?? m.in_degree ?? 0
  return Math.min(1, raw / maxBlast)
}

function maxBlastInGraph(
  graph: ModuleGraphInput,
  config: TriageConfig,
): number {
  const field = config.scoring.blast_source as keyof ModuleMetricsInput
  let max = 0
  for (const m of Object.values(graph.metrics)) {
    const raw = (m[field] as number | undefined) ?? m.in_degree ?? 0
    if (raw > max) max = raw
  }
  return max
}

/**
 * Apply blast escalation to the searcher's initial severity. Lifts severity
 * by AT MOST ONE LEVEL per call, regardless of blast — so a `low` finding can
 * only become `medium`, never `high` or `critical`, even when blast=1.0. This
 * keeps triage from overriding the searcher's own assessment too aggressively
 * (a long-method in a hub is still a long-method, not RCE). `else if` chain is
 * what enforces the single-step rule.
 */
function escalateBySeverity(
  initial: Severity,
  blast: number,
  config: TriageConfig,
): Severity {
  const t = config.severity_escalation.blast_thresholds
  if (initial === "low" && blast >= t.low_to_medium) return "medium"
  else if (initial === "medium" && blast >= t.medium_to_high) return "high"
  else if (initial === "high" && blast >= t.high_to_critical) return "critical"
  return initial
}

function computeFinalScore(
  severity: Severity,
  confidence: "low" | "medium" | "high",
  blast: number,
  isArchitectural: boolean,
  config: TriageConfig,
): number {
  const sevW = config.scoring.severity_weights[severity] ?? 0
  const confW = config.scoring.confidence_weights[confidence] ?? 0
  const w = config.scoring.weights
  const base = w.severity * sevW + w.blast * blast + w.confidence * confW
  const bonus = isArchitectural ? config.scoring.arch_bonus : 1
  return round4(bonus * base)
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000
}

// ─── core ──────────────────────────────────────────────────────────────

export function triage(input: TriageInput): TriageOutput {
  const { graph, tasks, parsedFindings, config, runId } = input
  // Tasks the orchestrator launched searchers for. If the slash-command
  // didn't drop a launched_tasks.json (legacy run), assume every planned task
  // was launched.
  const allPlannedIds = tasks.tasks.map((t) => t.id)
  const launchedIds =
    input.launchedTaskIds && input.launchedTaskIds.length > 0
      ? input.launchedTaskIds
      : allPlannedIds
  const launchedSet = new Set(launchedIds)

  // 1. Flatten parsed findings into IndividualFinding objects.
  let nextI = 1
  const individuals: IndividualFinding[] = []
  let totalInput = 0

  for (const fileBlock of parsedFindings.ok) {
    const taskModule =
      fileBlock.type === "module"
        ? taskFingerprintToModule(fileBlock.task_id, tasks)
        : null
    for (const item of fileBlock.findings) {
      totalInput += 1
      individuals.push({
        id: `I-${String(nextI).padStart(3, "0")}`,
        source_finding_ids: [`${fileBlock.task_id}::${item.id}`],
        task_ids: [fileBlock.task_id],
        category: item.category,
        smell_hint: item.smell_hint ?? null,
        confidence: item.confidence,
        severity_initial: item.severity_initial,
        severity: item.severity_initial, // escalated below
        severity_escalated: false,
        title: item.title,
        file: item.file,
        line_ranges: item.line_ranges,
        symbol: item.symbol,
        module: taskModule,
        evidence_bullets: item.evidence_bullets,
        consequence: item.consequence,
        blast: 0, // set in step 3
        final_score: 0,
        also_reported_by: [],
        hypothesis_ids: item.hypothesis_ids ?? [],
      })
      nextI += 1
    }
  }

  // 2. Exact dedup — bucket by (category, file, line_window, symbol).
  const exactBuckets = new Map<string, IndividualFinding[]>()
  for (const ind of individuals) {
    const key = buildExactKey(ind, config)
    if (!exactBuckets.has(key)) exactBuckets.set(key, [])
    exactBuckets.get(key)!.push(ind)
  }
  const afterExact: IndividualFinding[] = []
  for (const bucket of exactBuckets.values()) {
    if (bucket.length === 1) {
      afterExact.push(bucket[0])
      continue
    }
    bucket.sort(
      (x, y) =>
        config.scoring.confidence_weights[y.confidence] -
        config.scoring.confidence_weights[x.confidence],
    )
    const winner = bucket[0]
    for (let i = 1; i < bucket.length; i += 1) {
      mergeInto(winner, bucket[i])
    }
    winner.task_ids = Array.from(new Set(winner.task_ids))
    afterExact.push(winner)
  }

  // 3. Compute blast and escalate severity *before* fuzzy dedup. Fuzzy dedup
  //    needs blast for tie-break ordering, and the escalated severity is the
  //    canonical severity from this point onward.
  const maxBlast = maxBlastInGraph(graph, config)
  for (const f of afterExact) {
    f.blast = round4(blastFor(f.module, graph, config, maxBlast))
    const escalated = escalateBySeverity(f.severity_initial, f.blast, config)
    f.severity_escalated = escalated !== f.severity_initial
    f.severity = escalated
  }

  // 4. Fuzzy dedup — pair-wise within same category.
  const afterFuzzy: IndividualFinding[] = []
  const merged = new Set<string>()
  for (let i = 0; i < afterExact.length; i += 1) {
    if (merged.has(afterExact[i].id)) continue
    const a = afterExact[i]
    for (let j = i + 1; j < afterExact.length; j += 1) {
      if (merged.has(afterExact[j].id)) continue
      const b = afterExact[j]
      if (a.category !== b.category) continue
      if (fuzzySimilarity(a, b, config) >= config.dedup.fuzzy_threshold) {
        mergeInto(a, b)
        merged.add(b.id)
      }
    }
    a.task_ids = Array.from(new Set(a.task_ids))
    afterFuzzy.push(a)
  }

  // 5. Final score per individual.
  for (const f of afterFuzzy) {
    f.final_score = computeFinalScore(
      f.severity,
      f.confidence,
      f.blast,
      false,
      config,
    )
  }

  // 6. Cross-module auto-clustering by category. No whitelist — any category
  //    that hits min_modules distinct modules surfaces as an architectural
  //    finding.
  const archFindings: ArchitecturalFinding[] = []
  let nextA = 1
  const groups = new Map<string, IndividualFinding[]>()
  for (const f of afterFuzzy) {
    if (!f.module) continue // boundary findings have no single module
    if (!groups.has(f.category)) groups.set(f.category, [])
    groups.get(f.category)!.push(f)
  }
  // Iterate in deterministic order (sorted category).
  for (const category of Array.from(groups.keys()).sort()) {
    const members = groups.get(category)!
    const distinctModules = new Set(
      members.map((m) => m.module).filter((x): x is string => Boolean(x)),
    )
    if (distinctModules.size < config.cross_module_clusters.min_modules) {
      continue
    }
    const meanBlast =
      members.reduce((s, x) => s + x.blast, 0) / members.length
    const archSeverity = members.reduce<Severity>(
      (s, x) => escalateSeverity(s, x.severity),
      "low",
    )
    const archConfidence = members.reduce<"low" | "medium" | "high">(
      (s, x) => maxConfidence(s, x.confidence),
      "low",
    )
    const scopeArr = Array.from(distinctModules).sort()
    archFindings.push({
      id: `A-${String(nextA).padStart(3, "0")}`,
      category,
      scope: scopeArr,
      constituents: members
        .map((m) => m.id)
        .sort((a, b) => a.localeCompare(b)),
      count: members.length,
      severity: archSeverity,
      blast: round4(meanBlast),
      final_score: computeFinalScore(
        archSeverity,
        archConfidence,
        meanBlast,
        true,
        config,
      ),
      summary: `${members.length} occurrences across ${distinctModules.size} modules: ${scopeArr.slice(0, 5).join(", ")}${distinctModules.size > 5 ? ", …" : ""}`,
    })
    nextA += 1
  }
  archFindings.sort((x, y) => y.final_score - x.final_score)

  // 7. Coverage gaps and out-of-scope tasks.
  //   - Coverage gaps are tasks the orchestrator launched but the searcher
  //     either ran out of context for, errored out on, or never wrote a file
  //     for. These are real problems worth re-running.
  //   - Out-of-scope-by-cap are tasks the planner produced but the orchestrator
  //     explicitly chose not to launch (cap=N applied in the slash-command).
  //     They are not failures — they are just outside the user's selected
  //     budget.
  const coverageGaps: CoverageGap[] = []
  for (const block of parsedFindings.ok) {
    if (block.status === "partial-oversize") {
      coverageGaps.push({ task_id: block.task_id, reason: "partial-oversize" })
    } else if (block.status === "aborted") {
      coverageGaps.push({ task_id: block.task_id, reason: "aborted" })
    }
  }
  const seenTaskIds = new Set([
    ...parsedFindings.ok.map((b) => b.task_id),
    ...parsedFindings.rejected.map((r) => r.task_id),
  ])
  for (const id of launchedIds) {
    if (!seenTaskIds.has(id)) {
      coverageGaps.push({ task_id: id, reason: "missing-file" })
    }
  }
  const outOfScope: OutOfScopeTask[] = []
  for (const id of allPlannedIds) {
    if (!launchedSet.has(id)) {
      outOfScope.push({ task_id: id, reason: "capped-out" })
    }
  }

  // 8. Sort individuals by final_score desc, ties by id asc.
  afterFuzzy.sort(
    (a, b) => b.final_score - a.final_score || a.id.localeCompare(b.id),
  )

  // 9. Stats.
  const byCategory: Record<string, number> = {}
  const bySeverity: Record<Severity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  }
  const byModuleHeatmap: Record<string, number> = {}
  for (const f of afterFuzzy) {
    byCategory[f.category] = (byCategory[f.category] ?? 0) + 1
    bySeverity[f.severity] += 1
    if (f.module) {
      byModuleHeatmap[f.module] = (byModuleHeatmap[f.module] ?? 0) + 1
    }
  }

  const draft: TriageDraft = {
    schema_version: 2,
    run_id: runId,
    source_artifacts: {
      module_graph: "module_graph.json",
      tasks: "tasks.json",
      findings_dir: "findings/",
    },
    config,
    stats: {
      total_input: totalInput,
      after_exact_dedup: afterExact.length,
      after_fuzzy_dedup: afterFuzzy.length,
      architectural_clusters: archFindings.length,
      rejected: parsedFindings.rejected.length,
      launched_tasks: launchedIds.length,
      by_category: byCategory,
      by_severity: bySeverity,
      by_module_heatmap: byModuleHeatmap,
    },
    individual: afterFuzzy,
    architectural: archFindings,
    coverage_gaps: coverageGaps,
    out_of_scope_by_cap: outOfScope,
  }

  const rejected_md = renderRejectedMd(parsedFindings.rejected)
  return { draft, rejected_md }
}

function mergeInto(winner: IndividualFinding, loser: IndividualFinding): void {
  winner.also_reported_by.push({
    task_id: loser.task_ids[0],
    finding_id: loser.source_finding_ids[0],
    confidence: loser.confidence,
  })
  winner.task_ids.push(...loser.task_ids)
  winner.source_finding_ids.push(...loser.source_finding_ids)
  winner.confidence = maxConfidence(winner.confidence, loser.confidence)
  winner.severity = escalateSeverity(winner.severity, loser.severity)
  winner.severity_initial = escalateSeverity(
    winner.severity_initial,
    loser.severity_initial,
  )
  winner.severity_escalated =
    winner.severity_escalated || loser.severity_escalated
  for (const h of loser.hypothesis_ids) {
    if (!winner.hypothesis_ids.includes(h)) winner.hypothesis_ids.push(h)
  }
  if (!winner.smell_hint && loser.smell_hint) {
    winner.smell_hint = loser.smell_hint
  }
}

function renderRejectedMd(rejected: RejectedFinding[]): string {
  if (rejected.length === 0) {
    return "# Rejected findings\n\n_(none — every findings/*.json parsed cleanly)_\n"
  }
  const lines: string[] = []
  lines.push("# Rejected findings")
  lines.push("")
  lines.push(
    `${rejected.length} findings were dropped during triage parsing/validation. They are listed here for debugging the searcher prompt — they are NOT included in triage_draft.json.`,
  )
  lines.push("")
  for (const r of rejected) {
    lines.push(`## ${r.task_id} :: ${r.finding_id}`)
    lines.push("")
    lines.push(`**Reason**: ${r.reason}`)
    lines.push("")
    lines.push("```json")
    lines.push(JSON.stringify(r.raw, null, 2))
    lines.push("```")
    lines.push("")
  }
  return lines.join("\n")
}

// ─── parse + validate ─────────────────────────────────────────────────

export function parseAndValidate(
  task_id: string,
  raw: unknown,
): { ok?: FindingInput; rejected?: RejectedFinding[] } {
  if (!raw || typeof raw !== "object") {
    return {
      rejected: [
        {
          task_id,
          finding_id: "(file-level)",
          reason: "JSON did not parse to an object",
          raw,
        },
      ],
    }
  }
  const obj = raw as Record<string, unknown>
  const ok: FindingInput = {
    task_id: typeof obj.task_id === "string" ? obj.task_id : task_id,
    type: obj.type === "boundary" ? "boundary" : "module",
    status:
      obj.status === "complete" ||
      obj.status === "partial-oversize" ||
      obj.status === "aborted"
        ? obj.status
        : "complete",
    findings: [],
  }
  const rejected: RejectedFinding[] = []
  const items = Array.isArray(obj.findings) ? (obj.findings as unknown[]) : []
  for (const item of items) {
    const validation = validateFindingItem(item)
    if (validation.ok) {
      ok.findings.push(validation.ok)
    } else if (validation.rejected) {
      rejected.push({
        task_id,
        finding_id: validation.rejected.finding_id,
        reason: validation.rejected.reason,
        raw: item,
      })
    }
  }
  return { ok, rejected }
}

function validateFindingItem(
  raw: unknown,
): {
  ok?: FindingInputItem
  rejected?: { finding_id: string; reason: string }
} {
  if (!raw || typeof raw !== "object") {
    return { rejected: { finding_id: "(unknown)", reason: "not an object" } }
  }
  const o = raw as Record<string, unknown>
  const id = typeof o.id === "string" ? o.id : "(missing-id)"

  const category = typeof o.category === "string" ? o.category : null
  if (!category || category.length === 0) {
    return {
      rejected: { finding_id: id, reason: "missing or non-string category" },
    }
  }

  const conf = o.confidence
  if (conf !== "low" && conf !== "medium" && conf !== "high") {
    return {
      rejected: {
        finding_id: id,
        reason: `bad confidence: ${JSON.stringify(conf)} (need low/medium/high)`,
      },
    }
  }

  const sev = o.initial_severity
  if (sev !== "low" && sev !== "medium" && sev !== "high" && sev !== "critical") {
    return {
      rejected: {
        finding_id: id,
        reason: `bad initial_severity: ${JSON.stringify(sev)} (need low/medium/high/critical)`,
      },
    }
  }

  if (typeof o.file !== "string" || o.file.length === 0) {
    return { rejected: { finding_id: id, reason: "missing or empty file" } }
  }

  if (!Array.isArray(o.line_ranges)) {
    return {
      rejected: {
        finding_id: id,
        reason: "line_ranges must be an array of [start, end] pairs",
      },
    }
  }
  const line_ranges: number[][] = []
  for (const r of o.line_ranges as unknown[]) {
    if (
      !Array.isArray(r) ||
      r.length !== 2 ||
      typeof r[0] !== "number" ||
      typeof r[1] !== "number"
    ) {
      return {
        rejected: {
          finding_id: id,
          reason: `line_ranges contains a non-pair entry: ${JSON.stringify(r)}`,
        },
      }
    }
    line_ranges.push([r[0], r[1]])
  }

  if (typeof o.consequence !== "string" || o.consequence.length === 0) {
    return {
      rejected: { finding_id: id, reason: "missing or empty consequence" },
    }
  }

  const item: FindingInputItem = {
    id,
    category,
    smell_hint: typeof o.smell_hint === "string" ? o.smell_hint : undefined,
    confidence: conf,
    severity_initial: sev as Severity,
    title: typeof o.title === "string" ? o.title : id,
    file: o.file,
    line_ranges,
    symbol: typeof o.symbol === "string" ? o.symbol : null,
    evidence_bullets: Array.isArray(o.evidence_bullets)
      ? (o.evidence_bullets as unknown[]).filter(
          (x): x is string => typeof x === "string",
        )
      : [],
    consequence: o.consequence,
    hypothesis_ids: Array.isArray(o.hypothesis_ids)
      ? (o.hypothesis_ids as unknown[]).filter(
          (x): x is string => typeof x === "string",
        )
      : undefined,
  }
  return { ok: item }
}
