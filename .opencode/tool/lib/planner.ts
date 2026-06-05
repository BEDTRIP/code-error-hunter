// Pure planning logic — no filesystem, no IO. Takes parsed inputs (graph,
// signals, config), returns parsed outputs (tasks.json payload, brief seeds,
// plan.md text). The planner is task-only: it does not assign smell labels.
// Smell hypotheses are formed by the searcher subagent, guided by per-task
// briefs (built deterministically here + enriched by planner-scout LLM).

export interface ModuleGraph {
  schema_version: number
  module_count: number
  edge_count: number
  cycle_count: number
  cycle_max_len: number
  scc_count: number
  role_distribution: Record<string, number>
  nodes: { id: string }[]
  edges: { from: string; to: string; weight: number }[]
  metrics: Record<string, NodeMetrics>
  scc: string[][]
  cycles: string[][]
}

export interface NodeMetrics {
  in_degree: number
  out_degree: number
  betweenness: number
  role: string
  facade: string | null
  exports: string[]
  /**
   * Transitive in-degree: how many distinct modules can reach this node
   * through any-length import path. Powers blast_radius in triage.
   * Optional for backward compatibility with schema v2 graphs.
   */
  transitive_in_degree?: number
  /**
   * Transitive out-degree: how many distinct modules this node eventually
   * imports. Useful as a secondary signal for "how much I depend on".
   */
  transitive_out_degree?: number
}

export interface RawSignals {
  graph_module_count: number
  modules: Record<string, ModuleSignals>
  totals: {
    sloc: number
    function_count: number
    modules_in_graph: number
    modules_outside_graph: number
  }
}

export interface ModuleSignals {
  files: number
  in_graph: boolean
  loc: number
  sloc: number
  comments: number
  blank: number
  function_count: number
  max_cc: number
  avg_cc: number
  high_cc_funcs: HighCcFunc[]
}

export interface HighCcFunc {
  name: string
  complexity: number
  rank: string
  line: number
  file: string
}

export interface PlannerConfig {
  schema_version: number
  boundary_thresholds: {
    heavy_pair: number
    heavy_directed: number
    low_betweenness: number
  }
  priority_weights: {
    centrality: number
    complexity: number
    size: number
    user_focus: number
    kind_bonus: { module: number; boundary: number }
  }
  neighbors_top_k: number
  exports_visible: number
  max_loc_for_size_score: number
  context_soft_budget_kb: number
}

export interface NeighborRef {
  id: string
  facade: string | null
  edge_weight: number
  edge_direction: "in" | "out" | "both"
  exports: string[]
}

export interface ModuleTask {
  id: string
  type: "module"
  primary_module: string
  facade: string | null
  files_to_read: string[]
  exports: string[]
  neighbors: NeighborRef[]
  signals: ModuleSignals | null
  metrics: NodeMetrics
  priority: number
  priority_breakdown: PriorityBreakdown
  context_budget_kb: number
  oversize: boolean
}

export interface BoundaryTask {
  id: string
  type: "boundary"
  modules: string[]
  files_to_read: string[]
  trigger: "scc" | "heavy_mutual_pair" | "heavy_directed_into_low_betweenness"
  trigger_evidence: Record<string, unknown>
  priority: number
  priority_breakdown: PriorityBreakdown
  context_budget_kb: number
  oversize: boolean
}

export type Task = ModuleTask | BoundaryTask

export interface PriorityBreakdown {
  centrality: number
  complexity: number
  size: number
  user_focus: number
  kind_bonus: number
  raw: number
}

export interface PlannerInput {
  runId: string
  graph: ModuleGraph
  signals: RawSignals
  config: PlannerConfig
  userFocus?: string[] // file paths the user wants to emphasize
  /**
   * Path to the target project, relative to the skill workspace root, in
   * POSIX format (forward slashes). Example: "playground/flask".
   * Every facade path that comes from module_graph.metrics is joined with
   * this prefix, so consumers (searchers) can pass `files_to_read` and
   * `neighbors[].facade` directly to the OpenCode `read` tool without
   * additional path manipulation.
   */
  targetProjectRelative: string
}

export interface PlannerOutput {
  tasks_json: TasksJson
  /**
   * One brief seed per task — deterministic observations only. The plan
   * tool layers structural greps on top and writes briefs/<task_id>.json
   * to disk. The planner-scout LLM later fills in `investigation_brief`
   * and `open_questions`.
   */
  brief_seeds: BriefSeed[]
  plan_md: string
}

export interface TasksJson {
  schema_version: 2
  run_id: string
  source_artifacts: {
    module_graph: string
    raw_signals: string
    project_map: string
  }
  config: PlannerConfig
  stats: {
    total_tasks: number
    module_tasks: number
    boundary_tasks: number
    skipped_modules: number
    oversize_tasks: number
  }
  tasks: Task[]
}

// ─── brief format ─────────────────────────────────────────────────────────

/**
 * The "seed" produced inside the pure planner — observations derivable from
 * graph + signals only. The plan_tasks tool layers .py greps on top
 * (structural_observations) and writes the final briefs/<task_id>.json.
 */
export interface BriefSeed {
  task_id: string
  task_type: "module" | "boundary"
  /** Module id for module tasks, or null for boundary tasks. */
  module: string | null
  /** Member modules for boundary tasks; empty for module tasks. */
  modules: string[]
  files: string[]
  metric_observations: MetricObservation[]
  graph_observations: GraphObservation[]
}

export interface TaskBrief extends BriefSeed {
  structural_observations: StructuralObservation[]
  /** Free-form 3–6 sentence orientation paragraph; filled by planner-scout. */
  investigation_brief: string | null
  /** Open questions the searcher should answer; filled by planner-scout. */
  open_questions: string[]
}

export interface StructuralObservation {
  kind:
    | "mutable_default_argument"
    | "bare_except"
    | "broad_except"
    | "wildcard_import"
    | "long_signature"
    | "is_for_literal"
    | "assert_statement"
    | "pickle_load"
    | "yaml_unsafe_load"
    | "eval_or_exec"
    | "shell_true"
    | "del_method"
  file: string
  line: number
  snippet: string
  note: string | null
}

export interface MetricObservation {
  kind:
    | "high_loc"
    | "high_function_count"
    | "high_max_cc"
    | "many_high_cc_funcs"
    | "high_top_cc_function"
  value: number
  comparison: string
  note: string
}

export interface GraphObservation {
  kind:
    | "high_in_degree"
    | "high_out_degree"
    | "high_betweenness"
    | "high_transitive_in_degree"
    | "isolated"
    | "boundary_scc"
    | "boundary_mutual"
    | "boundary_directed"
  value: number | string
  comparison: string
  note: string
}

// ─── helpers ──────────────────────────────────────────────────────────────

function percentileLerp(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0
  if (sorted.length === 1) return sorted[0]
  const pos = q * (sorted.length - 1)
  const lo = Math.floor(pos)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo] * (1 - (pos - lo)) + sorted[hi] * (pos - lo)
}

function normMinMax(value: number, all: number[]): number {
  if (all.length === 0) return 0
  let min = all[0]
  let max = all[0]
  for (const v of all) {
    if (v < min) min = v
    if (v > max) max = v
  }
  if (max === min) return 0
  return (value - min) / (max - min)
}

function isPercentileAbove(
  value: number,
  all: number[],
  q: number,
): { hit: boolean; threshold: number } {
  if (all.length === 0) return { hit: false, threshold: 0 }
  const sorted = [...all].sort((a, b) => a - b)
  const threshold = percentileLerp(sorted, q / 100)
  return { hit: value > threshold, threshold }
}

function moduleTaskId(module: string): string {
  return `T-${module}`
}

function sccTaskId(index: number): string {
  return `B-scc${index + 1}`
}

function pairTaskId(a: string, b: string): string {
  const [x, y] = [a, b].sort()
  return `B-pair-${x}_${y}`
}

function directedTaskId(from: string, to: string): string {
  return `B-into-${from}_${to}`
}

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items))
}

// ─── core ─────────────────────────────────────────────────────────────────

export function plan(input: PlannerInput): PlannerOutput {
  const { graph, signals, config, runId, targetProjectRelative } = input
  const userFocus = input.userFocus ?? []
  const prefix = targetProjectRelative.replace(/\\/g, "/").replace(/\/+$/, "")

  const moduleIds = graph.nodes.map((n) => n.id).sort()
  const rawFacadeOf = (m: string) => graph.metrics[m]?.facade ?? null
  const facadeOf = (m: string): string | null => {
    const raw = rawFacadeOf(m)
    if (!raw) return null
    return prefix ? `${prefix}/${raw}` : raw
  }
  const exportsOf = (m: string) =>
    (graph.metrics[m]?.exports ?? []).slice(0, config.exports_visible)
  const sigOf = (m: string): ModuleSignals | null =>
    signals.modules[m] ?? null
  const metricsOf = (m: string): NodeMetrics | undefined =>
    graph.metrics[m]

  // arrays of values across all in-graph modules — used for min-max norm and
  // percentile rules.
  const inDegAll = moduleIds.map((m) => metricsOf(m)?.in_degree ?? 0)
  const outDegAll = moduleIds.map((m) => metricsOf(m)?.out_degree ?? 0)
  const betwAll = moduleIds.map((m) => metricsOf(m)?.betweenness ?? 0)
  const transitiveInAll = moduleIds.map(
    (m) => metricsOf(m)?.transitive_in_degree ?? 0,
  )
  const maxCcAll = moduleIds.map((m) => sigOf(m)?.max_cc ?? 0)
  const avgCcAll = moduleIds.map((m) => sigOf(m)?.avg_cc ?? 0)
  const hcCountAll = moduleIds.map(
    (m) => (sigOf(m)?.high_cc_funcs ?? []).length,
  )
  const locAll = moduleIds.map((m) => sigOf(m)?.loc ?? 0)
  const fnAll = moduleIds.map((m) => sigOf(m)?.function_count ?? 0)

  // ─── 1. neighbors per module (top-K by combined directed weight) ────────
  type EdgePair = { weight: number; direction: "in" | "out" | "both" }
  const neighborMap = new Map<string, Map<string, EdgePair>>()
  for (const m of moduleIds) neighborMap.set(m, new Map())
  for (const e of graph.edges) {
    if (!neighborMap.has(e.from) || !neighborMap.has(e.to)) continue
    const fromMap = neighborMap.get(e.from)!
    const prevOut = fromMap.get(e.to)
    fromMap.set(e.to, {
      weight: (prevOut?.weight ?? 0) + e.weight,
      direction: prevOut ? "both" : "out",
    })
    const toMap = neighborMap.get(e.to)!
    const prevIn = toMap.get(e.from)
    toMap.set(e.from, {
      weight: (prevIn?.weight ?? 0) + e.weight,
      direction: prevIn ? "both" : "in",
    })
  }

  function topNeighbors(m: string): NeighborRef[] {
    const inner = neighborMap.get(m) ?? new Map()
    const refs: NeighborRef[] = []
    for (const [other, ep] of inner.entries()) {
      refs.push({
        id: other,
        facade: facadeOf(other),
        edge_weight: ep.weight,
        edge_direction: ep.direction,
        exports: exportsOf(other),
      })
    }
    refs.sort((a, b) => b.edge_weight - a.edge_weight)
    return refs.slice(0, config.neighbors_top_k)
  }

  // ─── 2. boundary tasks — collect first so dedup works ───────────────────
  const boundaryTasks: BoundaryTask[] = []
  const boundaryCoveredPair = new Set<string>() // "a|b" sorted

  // 2a. SCC tasks
  for (let i = 0; i < graph.scc.length; i += 1) {
    const members = graph.scc[i]
    if (members.length < 2) continue
    const files = unique(
      members
        .map((m) => facadeOf(m))
        .filter((p): p is string => Boolean(p)),
    )
    boundaryTasks.push({
      id: sccTaskId(i),
      type: "boundary",
      modules: [...members].sort(),
      files_to_read: files,
      trigger: "scc",
      trigger_evidence: { scc_index: i, scc_size: members.length },
      priority: 0,
      priority_breakdown: zeroBreakdown(),
      context_budget_kb: 0,
      oversize: false,
    })
    for (let a = 0; a < members.length; a += 1) {
      for (let b = a + 1; b < members.length; b += 1) {
        boundaryCoveredPair.add([members[a], members[b]].sort().join("|"))
      }
    }
  }

  // 2b. heavy_mutual_pair (skip pairs already covered by SCC)
  const seenPair = new Set<string>()
  for (const e of graph.edges) {
    const key = [e.from, e.to].sort().join("|")
    if (seenPair.has(key)) continue
    seenPair.add(key)
    if (boundaryCoveredPair.has(key)) continue

    const ab = (neighborMap.get(e.from)?.get(e.to))?.weight ?? 0
    const bafromTo = neighborMap.get(e.to)?.get(e.from)
    if (!bafromTo) continue // not mutual
    const ba = bafromTo.weight
    const total = ab + ba
    if (total < config.boundary_thresholds.heavy_pair) continue

    const [x, y] = [e.from, e.to].sort()
    const files = unique(
      [facadeOf(x), facadeOf(y)].filter((p): p is string => Boolean(p)),
    )
    boundaryTasks.push({
      id: pairTaskId(x, y),
      type: "boundary",
      modules: [x, y],
      files_to_read: files,
      trigger: "heavy_mutual_pair",
      trigger_evidence: {
        weight_a_to_b: ab,
        weight_b_to_a: ba,
        weight_total: total,
      },
      priority: 0,
      priority_breakdown: zeroBreakdown(),
      context_budget_kb: 0,
      oversize: false,
    })
    boundaryCoveredPair.add(key)
  }

  // 2c. heavy_directed_into_low_betweenness — only emit if the pair is NOT
  // already covered by an SCC task. Inside an SCC, this trigger is redundant
  // (the SCC task already says "look at how these modules are tangled");
  // outside an SCC, it specifically says "this edge reaches into an inner
  // module that the rest of the project does not mediate through".
  for (const e of graph.edges) {
    if (e.weight < config.boundary_thresholds.heavy_directed) continue
    const targetBetw = metricsOf(e.to)?.betweenness ?? 0
    if (targetBetw >= config.boundary_thresholds.low_betweenness) continue
    const key = [e.from, e.to].sort().join("|")
    if (boundaryCoveredPair.has(key)) continue
    const files = unique(
      [facadeOf(e.from), facadeOf(e.to)].filter(
        (p): p is string => Boolean(p),
      ),
    )
    boundaryTasks.push({
      id: directedTaskId(e.from, e.to),
      type: "boundary",
      modules: [e.from, e.to],
      files_to_read: files,
      trigger: "heavy_directed_into_low_betweenness",
      trigger_evidence: {
        edge_weight: e.weight,
        target_betweenness: targetBetw,
      },
      priority: 0,
      priority_breakdown: zeroBreakdown(),
      context_budget_kb: 0,
      oversize: false,
    })
    boundaryCoveredPair.add(key)
  }

  // ─── 3. module tasks ───────────────────────────────────────────────────
  const moduleTasks: ModuleTask[] = moduleIds.map((m) => {
    const rawMetrics = metricsOf(m)!
    const metrics: NodeMetrics = {
      ...rawMetrics,
      facade: facadeOf(m),
      exports: exportsOf(m),
    }
    const sig = sigOf(m)
    const facade = facadeOf(m)
    const files: string[] = facade ? [facade] : []
    return {
      id: moduleTaskId(m),
      type: "module",
      primary_module: m,
      facade,
      files_to_read: files,
      exports: exportsOf(m),
      neighbors: topNeighbors(m),
      signals: sig,
      metrics,
      priority: 0,
      priority_breakdown: zeroBreakdown(),
      context_budget_kb: 0,
      oversize: false,
    }
  })

  // ─── 4. priority ────────────────────────────────────────────────────────
  for (const t of moduleTasks) {
    const m = t.primary_module
    t.priority_breakdown = computePriority({
      kind: "module",
      inDeg: metricsOf(m)?.in_degree ?? 0,
      betw: metricsOf(m)?.betweenness ?? 0,
      maxCc: sigOf(m)?.max_cc ?? 0,
      avgCc: sigOf(m)?.avg_cc ?? 0,
      hcCount: (sigOf(m)?.high_cc_funcs ?? []).length,
      loc: sigOf(m)?.loc ?? 0,
      files: t.files_to_read,
      ctx: { inDegAll, betwAll, maxCcAll, avgCcAll, hcCountAll, userFocus },
      config,
    })
    t.priority = round4(t.priority_breakdown.raw)
  }
  for (const t of boundaryTasks) {
    const memberInDeg = t.modules.map((m) => metricsOf(m)?.in_degree ?? 0)
    const memberBetw = t.modules.map((m) => metricsOf(m)?.betweenness ?? 0)
    const memberMaxCc = t.modules.map((m) => sigOf(m)?.max_cc ?? 0)
    const memberAvgCc = t.modules.map((m) => sigOf(m)?.avg_cc ?? 0)
    const memberHc = t.modules.map(
      (m) => (sigOf(m)?.high_cc_funcs ?? []).length,
    )
    const memberLoc = t.modules.map((m) => sigOf(m)?.loc ?? 0)
    const triggerStrength = computeTriggerStrength(t)
    t.priority_breakdown = computePriority({
      kind: "boundary",
      inDeg: Math.max(...memberInDeg),
      betw: Math.max(...memberBetw),
      maxCc: Math.max(...memberMaxCc),
      avgCc: Math.max(...memberAvgCc),
      hcCount: Math.max(...memberHc),
      loc: Math.max(...memberLoc),
      files: t.files_to_read,
      triggerStrength,
      ctx: { inDegAll, betwAll, maxCcAll, avgCcAll, hcCountAll, userFocus },
      config,
    })
    t.priority = round4(t.priority_breakdown.raw)
  }

  // ─── 5. context_budget_kb (best-effort estimate) ────────────────────────
  for (const t of moduleTasks) {
    const sig = t.signals
    const selfKb = (sig?.loc ?? 0) * 0.04
    const neighborsRefsKb = 0.5 * t.neighbors.length
    const total = Math.round(selfKb + neighborsRefsKb + 4)
    t.context_budget_kb = total
    t.oversize = total > config.context_soft_budget_kb
  }
  for (const t of boundaryTasks) {
    const filesKb = t.modules.reduce(
      (acc, m) => acc + (sigOf(m)?.loc ?? 0) * 0.04,
      0,
    )
    const total = Math.round(filesKb + 4)
    t.context_budget_kb = total
    const tooManyMembers = t.modules.length > 5
    t.oversize = total > config.context_soft_budget_kb || tooManyMembers
  }

  // ─── 6. final ordering ────────────────────────────────────────────────
  const allTasks: Task[] = [...moduleTasks, ...boundaryTasks]
  allTasks.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority
    return a.id.localeCompare(b.id)
  })

  // ─── 7. brief seeds (deterministic graph + signals observations) ────────
  const percCtxForBrief: PercCtxBrief = {
    locAll,
    fnAll,
    inDegAll,
    outDegAll,
    transitiveInAll,
    betwAll,
    maxCcAll,
    hcCountAll,
  }
  const brief_seeds: BriefSeed[] = allTasks.map((t) =>
    buildBriefSeed(t, sigOf, metricsOf, percCtxForBrief),
  )

  const stats = {
    total_tasks: allTasks.length,
    module_tasks: moduleTasks.length,
    boundary_tasks: boundaryTasks.length,
    skipped_modules: 0,
    oversize_tasks: allTasks.filter((t) => t.oversize).length,
  }

  const tasks_json: TasksJson = {
    schema_version: 2,
    run_id: runId,
    source_artifacts: {
      module_graph: "module_graph.json",
      raw_signals: "raw_signals.json",
      project_map: "project_map.md",
    },
    config,
    stats,
    tasks: allTasks,
  }

  const plan_md = renderPlanMd(tasks_json, graph)
  return { tasks_json, brief_seeds, plan_md }
}

// ─── brief seed building ──────────────────────────────────────────────────

interface PercCtxBrief {
  locAll: number[]
  fnAll: number[]
  inDegAll: number[]
  outDegAll: number[]
  transitiveInAll: number[]
  betwAll: number[]
  maxCcAll: number[]
  hcCountAll: number[]
}

function buildBriefSeed(
  task: Task,
  sigOf: (m: string) => ModuleSignals | null,
  metricsOf: (m: string) => NodeMetrics | undefined,
  ctx: PercCtxBrief,
): BriefSeed {
  if (task.type === "module") {
    const sig = sigOf(task.primary_module)
    const m = metricsOf(task.primary_module)
    return {
      task_id: task.id,
      task_type: "module",
      module: task.primary_module,
      modules: [],
      files: [...task.files_to_read],
      metric_observations: buildModuleMetricObs(sig, ctx),
      graph_observations: buildModuleGraphObs(m, ctx),
    }
  }
  // boundary: aggregate across members; trigger gives the headline graph_obs
  const memberSigs = task.modules
    .map((m) => sigOf(m))
    .filter((s): s is ModuleSignals => Boolean(s))
  const aggMetric = aggregateBoundaryMetricObs(memberSigs, ctx)
  return {
    task_id: task.id,
    task_type: "boundary",
    module: null,
    modules: [...task.modules],
    files: [...task.files_to_read],
    metric_observations: aggMetric,
    graph_observations: [buildBoundaryGraphObs(task)],
  }
}

function buildModuleMetricObs(
  sig: ModuleSignals | null,
  ctx: PercCtxBrief,
): MetricObservation[] {
  const out: MetricObservation[] = []
  if (!sig) return out
  const locP = isPercentileAbove(sig.loc, ctx.locAll, 90)
  if (locP.hit) {
    out.push({
      kind: "high_loc",
      value: sig.loc,
      comparison: `> p90 (~${Math.round(locP.threshold)})`,
      note: `Module is large by line count. Worth checking for Long Method / Large Class smells.`,
    })
  }
  const fnP = isPercentileAbove(sig.function_count, ctx.fnAll, 90)
  if (fnP.hit) {
    out.push({
      kind: "high_function_count",
      value: sig.function_count,
      comparison: `> p90 (~${Math.round(fnP.threshold)})`,
      note: `Many functions concentrated in one module. Worth checking responsibilities.`,
    })
  }
  if (sig.max_cc >= 15) {
    out.push({
      kind: "high_max_cc",
      value: sig.max_cc,
      comparison: `>= 15 (radon C+)`,
      note: `At least one function has high cyclomatic complexity.`,
    })
  }
  if (sig.high_cc_funcs.length >= 3) {
    out.push({
      kind: "many_high_cc_funcs",
      value: sig.high_cc_funcs.length,
      comparison: `>= 3 high-CC functions`,
      note: `Complexity is dispersed, not isolated to a single hot spot.`,
    })
  }
  // Surface the single worst function if it stands out from peers.
  const top = sig.high_cc_funcs[0]
  if (top && top.complexity >= 12) {
    out.push({
      kind: "high_top_cc_function",
      value: top.complexity,
      comparison: `${top.name} @ ${top.file}:${top.line}`,
      note: `Likely Long Method candidate; start the investigation here.`,
    })
  }
  return out
}

function aggregateBoundaryMetricObs(
  sigs: ModuleSignals[],
  ctx: PercCtxBrief,
): MetricObservation[] {
  if (sigs.length === 0) return []
  const totalLoc = sigs.reduce((a, s) => a + s.loc, 0)
  const out: MetricObservation[] = []
  const locP = isPercentileAbove(totalLoc, ctx.locAll, 90)
  if (locP.hit) {
    out.push({
      kind: "high_loc",
      value: totalLoc,
      comparison: `combined LOC across boundary members`,
      note: `Boundary covers a substantial slice of code.`,
    })
  }
  const maxCc = Math.max(...sigs.map((s) => s.max_cc), 0)
  if (maxCc >= 15) {
    out.push({
      kind: "high_max_cc",
      value: maxCc,
      comparison: `>= 15 in at least one member`,
      note: `Complex methods on the boundary increase coupling risk.`,
    })
  }
  return out
}

function buildModuleGraphObs(
  m: NodeMetrics | undefined,
  ctx: PercCtxBrief,
): GraphObservation[] {
  const out: GraphObservation[] = []
  if (!m) return out
  const inP = isPercentileAbove(m.in_degree, ctx.inDegAll, 95)
  if (inP.hit) {
    out.push({
      kind: "high_in_degree",
      value: m.in_degree,
      comparison: `> p95 (~${Math.round(inP.threshold)})`,
      note: `Many modules import from this one. Changes have wide blast radius — watch for Large Class / God Object.`,
    })
  }
  const outP = isPercentileAbove(m.out_degree, ctx.outDegAll, 90)
  if (outP.hit) {
    out.push({
      kind: "high_out_degree",
      value: m.out_degree,
      comparison: `> p90 (~${Math.round(outP.threshold)})`,
      note: `Module reaches into many other modules. Worth checking Dispersed Coupling / Feature Envy.`,
    })
  }
  const betwP = isPercentileAbove(m.betweenness, ctx.betwAll, 90)
  if (betwP.hit && m.betweenness > 0) {
    out.push({
      kind: "high_betweenness",
      value: round4(m.betweenness),
      comparison: `> p90 (~${round4(betwP.threshold)})`,
      note: `Module sits on many shortest paths — central in the dependency flow.`,
    })
  }
  const tin = m.transitive_in_degree
  if (typeof tin === "number") {
    const tinP = isPercentileAbove(tin, ctx.transitiveInAll, 90)
    if (tinP.hit) {
      out.push({
        kind: "high_transitive_in_degree",
        value: tin,
        comparison: `> p90 (~${Math.round(tinP.threshold)})`,
        note: `Reachable transitively from many modules — high real blast radius.`,
      })
    }
  }
  if (m.role === "isolated") {
    out.push({
      kind: "isolated",
      value: "isolated",
      comparison: `role = isolated`,
      note: `No incoming or outgoing imports inside the analyzed scope. May be unused, or imported via a non-static mechanism.`,
    })
  }
  return out
}

function buildBoundaryGraphObs(task: BoundaryTask): GraphObservation {
  if (task.trigger === "scc") {
    return {
      kind: "boundary_scc",
      value: (task.trigger_evidence.scc_size as number) ?? task.modules.length,
      comparison: `SCC of ${task.modules.length} modules`,
      note: `Modules form a strongly connected component — they import each other transitively. Look for circular contracts and shared mutable state.`,
    }
  }
  if (task.trigger === "heavy_mutual_pair") {
    return {
      kind: "boundary_mutual",
      value: (task.trigger_evidence.weight_total as number) ?? 0,
      comparison: `mutual edges total weight`,
      note: `Two modules import each other heavily. Either the boundary is wrong, or one of them leaks abstractions across the line.`,
    }
  }
  return {
    kind: "boundary_directed",
    value: (task.trigger_evidence.edge_weight as number) ?? 0,
    comparison: `single directed edge weight`,
    note: `Heavy directed edge into a low-betweenness target — caller may be reaching into private internals of the callee.`,
  }
}

// ─── priority ─────────────────────────────────────────────────────────────

interface PriorityArgs {
  kind: "module" | "boundary"
  inDeg: number
  betw: number
  maxCc: number
  avgCc: number
  hcCount: number
  loc: number
  files: string[]
  triggerStrength?: number
  ctx: {
    inDegAll: number[]
    betwAll: number[]
    maxCcAll: number[]
    avgCcAll: number[]
    hcCountAll: number[]
    userFocus: string[]
  }
  config: PlannerConfig
}

function computePriority(a: PriorityArgs): PriorityBreakdown {
  const w = a.config.priority_weights
  const centrality =
    0.5 * normMinMax(a.inDeg, a.ctx.inDegAll) +
    0.5 * normMinMax(a.betw, a.ctx.betwAll)
  const complexity =
    0.5 * normMinMax(a.maxCc, a.ctx.maxCcAll) +
    0.3 * normMinMax(a.avgCc, a.ctx.avgCcAll) +
    0.2 * normMinMax(a.hcCount, a.ctx.hcCountAll)
  const sizeRaw = Math.log10(a.loc + 1) / Math.log10(a.config.max_loc_for_size_score)
  const size = Math.max(0, Math.min(1, sizeRaw))
  const userFocus =
    a.ctx.userFocus.length > 0 &&
    a.files.some((f) => a.ctx.userFocus.some((p) => f.includes(p)))
      ? 1
      : 0
  const trigger = a.triggerStrength ?? 0
  const kind = w.kind_bonus[a.kind]
  const sizeWeight = a.kind === "boundary" ? w.size * 0.5 : w.size
  const triggerWeight = a.kind === "boundary" ? w.size * 0.5 : 0
  const raw =
    kind *
    (w.centrality * centrality +
      w.complexity * complexity +
      sizeWeight * size +
      triggerWeight * trigger +
      w.user_focus * userFocus)
  return {
    centrality: round4(centrality),
    complexity: round4(complexity),
    size: round4(size),
    user_focus: userFocus,
    kind_bonus: kind,
    raw: round4(raw),
  }
}

function computeTriggerStrength(t: BoundaryTask): number {
  if (t.trigger === "scc") {
    const size = (t.trigger_evidence.scc_size as number) ?? 2
    return Math.min(1, size / 10)
  }
  if (t.trigger === "heavy_mutual_pair") {
    const total = (t.trigger_evidence.weight_total as number) ?? 0
    return Math.min(1, total / 20)
  }
  if (t.trigger === "heavy_directed_into_low_betweenness") {
    const w = (t.trigger_evidence.edge_weight as number) ?? 0
    return Math.min(1, w / 15)
  }
  return 0
}

function zeroBreakdown(): PriorityBreakdown {
  return {
    centrality: 0,
    complexity: 0,
    size: 0,
    user_focus: 0,
    kind_bonus: 0,
    raw: 0,
  }
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000
}

// ─── plan.md rendering ────────────────────────────────────────────────────

function renderPlanMd(t: TasksJson, graph: ModuleGraph): string {
  const lines: string[] = []
  lines.push("# Plan")
  lines.push("")
  lines.push(`- **Run**: \`${t.run_id}\``)
  lines.push(`- **Total tasks**: ${t.stats.total_tasks}`)
  lines.push(
    `- **Module tasks**: ${t.stats.module_tasks}, **Boundary tasks**: ${t.stats.boundary_tasks}`,
  )
  lines.push(`- **Oversize tasks**: ${t.stats.oversize_tasks}`)
  lines.push("")

  lines.push("## Top tasks by priority")
  lines.push("")
  lines.push(
    "| # | Task ID | Type | Focus | Priority | Trigger / Module |",
  )
  lines.push("|---|---|---|---|---|---|")
  const top = t.tasks.slice(0, Math.min(10, t.tasks.length))
  top.forEach((task, i) => {
    let focus: string
    let trigger: string
    if (task.type === "module") {
      focus = `\`${task.primary_module}\` (role=${task.metrics.role}, in=${task.metrics.in_degree}, max_cc=${task.signals?.max_cc ?? "?"})`
      trigger = `\`${task.primary_module}\``
    } else {
      focus = `${task.modules.length} modules`
      trigger = task.trigger
    }
    lines.push(
      `| ${i + 1} | \`${task.id}\` | ${task.type} | ${focus} | ${task.priority} | ${trigger} |`,
    )
  })
  lines.push("")

  lines.push("## Boundary tasks (all)")
  lines.push("")
  const boundaries = t.tasks.filter(
    (x): x is BoundaryTask => x.type === "boundary",
  )
  if (boundaries.length === 0) {
    lines.push("_(none)_")
  } else {
    lines.push("| Task ID | Trigger | Modules | Priority |")
    lines.push("|---|---|---|---|")
    for (const b of boundaries) {
      lines.push(
        `| \`${b.id}\` | ${b.trigger} | ${b.modules
          .map((m) => "`" + m + "`")
          .join(", ")} | ${b.priority} |`,
      )
    }
  }
  lines.push("")

  lines.push("## Graph context")
  lines.push("")
  lines.push(
    `- Modules in graph: ${graph.module_count}, edges: ${graph.edge_count}, cycles: ${graph.cycle_count} (max len ${graph.cycle_max_len})`,
  )
  lines.push(`- SCC count (size ≥ 2): ${graph.scc_count}`)
  lines.push(
    "- Role distribution: " +
      Object.entries(graph.role_distribution)
        .map(([k, v]) => `${k}=${v}`)
        .join(", "),
  )
  lines.push("")

  lines.push("## Notes")
  lines.push("")
  lines.push(
    "- This file is generated by `plan_tasks` and is read-only. Re-run the tool to refresh.",
  )
  lines.push(
    "- Each task has its own `briefs/<task_id>.json` with structural/metric/graph observations and (after planner-scout runs) an investigation brief.",
  )
  lines.push(
    "- The searcher uses the brief as a starting point; the smell catalogue at `patterns/python-pitfalls.md` is recommendatory.",
  )
  lines.push(
    "- Priority is a relative score within this run, not a global severity.",
  )
  lines.push("")

  return lines.join("\n")
}
