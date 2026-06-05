// Pure post-scout rescoring logic. Reads tasks (already prioritized by
// plan_tasks) plus per-task briefs (already enriched by planner-scout) and
// produces a new prioritization that takes the scout's open-vocab smell hints
// into account.
//
// Contract:
//   final_priority = base_priority * (1 + min(scout_boost, max_boost))
//
// scout_boost is the saturated sum of per-hit weights, where the weight comes
// from a `smell_hint -> weight` map. Hits without a smell_hint use a default
// weight; smell_hints not in the map also fall back to the default. The cap
// (`max_boost`) keeps a flood of low-severity hits from overwhelming truly
// high-priority tasks.
//
// This module is IO-free so it can be smoke-tested in isolation.

// ─── input types ────────────────────────────────────────────────────────

export interface ScoutObservationInput {
  kind: string
  smell_hint?: string
  file?: string
  line?: number
  snippet?: string
  note?: string
}

export interface ScoutQueryInput {
  smell_hint?: string
  pattern?: string
  hits?: number
}

export interface BriefInput {
  task_id: string
  scout_observations?: ScoutObservationInput[]
  scout_queries?: ScoutQueryInput[]
}

/**
 * The shape of one entry in `tasks.json` we care about. We carry the rest
 * through opaquely (`Record<string, unknown>`) so the rescorer never has to
 * know about every planner field.
 */
export interface TaskInput extends Record<string, unknown> {
  id: string
  priority: number
  base_priority?: number
  priority_breakdown?: Record<string, number>
}

export interface TasksJsonInput extends Record<string, unknown> {
  tasks: TaskInput[]
}

// ─── config ─────────────────────────────────────────────────────────────

export interface RescoreConfig {
  schema_version: number
  /**
   * Per-hit boost weights keyed by smell_hint. Missing smell_hints fall back
   * to `default_weight`. Use the keys exactly as they appear in
   * patterns/python-pitfalls.md (e.g. "B14", "A5").
   */
  smell_weights: Record<string, number>
  default_weight: number
  /**
   * Per-task ceiling on summed boost. Without a cap, a noisy module with 50
   * trivial hits would overwhelm a hub with one critical hit.
   */
  max_boost: number
  /** Whether boost multiplies (1 + boost) or adds to base_priority. */
  mode: "multiplicative" | "additive"
}

export const DEFAULT_RESCORE_CONFIG: RescoreConfig = {
  schema_version: 1,
  smell_weights: {
    // ── high security risk ────────────────────────────────
    B14: 0.5, // unsafe exec (eval/pickle/yaml.load/shell=True)
    B15: 0.5, // hardcoded secrets
    B16: 0.4, // weak randomness used for security
    // ── high correctness / runtime risk ───────────────────
    B9: 0.3, // sync I/O inside async def
    B11: 0.3, // resource leak — no context manager
    B12: 0.3, // exception in __init__ without cleanup
    B22: 0.3, // recursion without depth control
    // ── frequent bug sources ──────────────────────────────
    B1: 0.25, // mutable default argument
    B2: 0.25, // late-binding closure in loop
    B3: 0.25, // modifying collection during iteration
    B10: 0.25, // mutable class attribute
    B7: 0.2, // type annotation lie
    B8: 0.2, // inconsistent return type
    B19: 0.2, // asymmetric dunder methods
    B23: 0.2, // quadratic on lists
    B24: 0.2, // unbounded lru_cache
    // ── architectural smells ──────────────────────────────
    A1: 0.2, // long method
    A3: 0.2, // large class
    A5: 0.2, // feature envy
    A7: 0.2, // intensive coupling
    A8: 0.2, // refused bequest
    // ── lower-priority hints ──────────────────────────────
    A2: 0.15, // long parameter list
    A4: 0.15, // data class
    A6: 0.15, // dispersed coupling
    B4: 0.15, // bare/broad except
    B5: 0.15, // assert as runtime check
    B21: 0.15, // logging mistakes
    B6: 0.1, // is for literal
    B13: 0.1, // __del__ for cleanup
    B17: 0.1, // float equality
    B18: 0.1, // wildcard import
    B20: 0.05, // single-element tuple without comma
  },
  default_weight: 0.1,
  max_boost: 1.0,
  mode: "multiplicative",
}

// ─── output types ───────────────────────────────────────────────────────

export interface RescoredTask extends TaskInput {
  base_priority: number
  scout_boost: number
  scout_observations_count: number
  /** Map smell_hint -> count of observations contributing to boost. */
  scout_boost_breakdown: Record<string, number>
  /** True iff this task moved up or down vs the input order. */
  rank_changed: boolean
  /** 0-indexed position in the input order. */
  rank_before: number
  /** 0-indexed position in the rescored order. */
  rank_after: number
}

export interface RescoreResult {
  tasks_json: TasksJsonInput
  plan_md: string
  stats: {
    total_tasks: number
    rescored_tasks: number
    skipped_no_brief: number
    boost_saturated: number
    rank_changes: number
    moved_into_top10: string[]
    moved_out_of_top10: string[]
    by_smell_hits: Record<string, number>
  }
}

export interface RescoreInput {
  runId: string
  tasksJson: TasksJsonInput
  briefsByTaskId: Record<string, BriefInput | undefined>
  config: RescoreConfig
}

// ─── core ──────────────────────────────────────────────────────────────

export function rescore(input: RescoreInput): RescoreResult {
  const { tasksJson, briefsByTaskId, config, runId } = input
  const inputTasks = tasksJson.tasks
  const rankBefore = new Map<string, number>()
  inputTasks.forEach((t, i) => rankBefore.set(t.id, i))

  let skippedNoBrief = 0
  let saturated = 0
  const bySmellHits: Record<string, number> = {}

  const rescored: RescoredTask[] = inputTasks.map((task, i) => {
    const base = task.base_priority ?? task.priority
    const brief = briefsByTaskId[task.id]
    if (!brief) {
      skippedNoBrief += 1
      return {
        ...task,
        priority: round4(base),
        base_priority: round4(base),
        scout_boost: 0,
        scout_observations_count: 0,
        scout_boost_breakdown: {},
        rank_changed: false,
        rank_before: i,
        rank_after: i,
      }
    }
    const observations = brief.scout_observations ?? []
    const breakdown: Record<string, number> = {}
    let rawBoost = 0
    for (const obs of observations) {
      const hint = obs.smell_hint ?? "(no-hint)"
      const weight =
        obs.smell_hint && obs.smell_hint in config.smell_weights
          ? config.smell_weights[obs.smell_hint]
          : config.default_weight
      rawBoost += weight
      breakdown[hint] = (breakdown[hint] ?? 0) + 1
      bySmellHits[hint] = (bySmellHits[hint] ?? 0) + 1
    }
    const boost = Math.min(rawBoost, config.max_boost)
    if (rawBoost > config.max_boost) saturated += 1

    const newPriority =
      config.mode === "multiplicative"
        ? base * (1 + boost)
        : base + boost
    return {
      ...task,
      priority: round4(newPriority),
      base_priority: round4(base),
      scout_boost: round4(boost),
      scout_observations_count: observations.length,
      scout_boost_breakdown: breakdown,
      rank_changed: false, // filled below after sort
      rank_before: i,
      rank_after: i, // filled below after sort
    }
  })

  // Sort desc by new priority. Ties broken by id asc for stability.
  rescored.sort(
    (a, b) =>
      b.priority - a.priority || a.id.localeCompare(b.id),
  )

  // Fill rank_after / rank_changed.
  let rankChanges = 0
  const top10Before = new Set(
    inputTasks.slice(0, 10).map((t) => t.id),
  )
  const top10After = new Set(
    rescored.slice(0, 10).map((t) => t.id),
  )
  rescored.forEach((t, i) => {
    t.rank_after = i
    if (t.rank_before !== i) {
      t.rank_changed = true
      rankChanges += 1
    }
  })
  const movedInto: string[] = []
  const movedOut: string[] = []
  for (const id of top10After) {
    if (!top10Before.has(id)) movedInto.push(id)
  }
  for (const id of top10Before) {
    if (!top10After.has(id)) movedOut.push(id)
  }

  const newTasksJson: TasksJsonInput = {
    ...tasksJson,
    rescore: {
      schema_version: config.schema_version,
      run_id: runId,
      config,
      stats: {
        rescored_tasks: rescored.length - skippedNoBrief,
        skipped_no_brief: skippedNoBrief,
        boost_saturated: saturated,
        rank_changes: rankChanges,
        moved_into_top10: movedInto.sort((a, b) => a.localeCompare(b)),
        moved_out_of_top10: movedOut.sort((a, b) => a.localeCompare(b)),
      },
    },
    tasks: rescored,
  }

  const planMd = renderPlanMd({
    runId,
    rescored,
    inputTasks,
    config,
    movedInto,
    movedOut,
    rankChanges,
    bySmellHits,
  })

  return {
    tasks_json: newTasksJson,
    plan_md: planMd,
    stats: {
      total_tasks: rescored.length,
      rescored_tasks: rescored.length - skippedNoBrief,
      skipped_no_brief: skippedNoBrief,
      boost_saturated: saturated,
      rank_changes: rankChanges,
      moved_into_top10: movedInto,
      moved_out_of_top10: movedOut,
      by_smell_hits: bySmellHits,
    },
  }
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000
}

function renderPlanMd(args: {
  runId: string
  rescored: RescoredTask[]
  inputTasks: TaskInput[]
  config: RescoreConfig
  movedInto: string[]
  movedOut: string[]
  rankChanges: number
  bySmellHits: Record<string, number>
}): string {
  const {
    runId,
    rescored,
    inputTasks,
    config,
    movedInto,
    movedOut,
    rankChanges,
    bySmellHits,
  } = args

  const lines: string[] = []
  lines.push(`# Plan — ${runId}`)
  lines.push("")
  lines.push(
    "_Rescored after planner-scout. Priority = base_priority × (1 + min(scout_boost, max_boost))._",
  )
  lines.push("")
  lines.push("## Top tasks (rescored)")
  lines.push("")
  lines.push(
    "| # | id | type | priority | base | boost | scout_obs | rank_change |",
  )
  lines.push("|---|---|---|---|---|---|---|---|")
  const topN = Math.min(rescored.length, 15)
  for (let i = 0; i < topN; i += 1) {
    const t = rescored[i]
    const change =
      t.rank_before === i ? "—" : `${t.rank_before}→${i}`
    lines.push(
      `| ${i + 1} | \`${t.id}\` | ${
        (t as { type?: string }).type ?? ""
      } | ${t.priority.toFixed(4)} | ${t.base_priority.toFixed(
        4,
      )} | +${t.scout_boost.toFixed(4)} | ${
        t.scout_observations_count
      } | ${change} |`,
    )
  }
  lines.push("")

  lines.push("## Rank movement")
  lines.push("")
  lines.push(`- Total rank changes: **${rankChanges}** of ${rescored.length}`)
  if (movedInto.length) {
    lines.push(
      `- Moved into top-10: ${movedInto
        .map((id) => `\`${id}\``)
        .join(", ")}`,
    )
  } else {
    lines.push("- Moved into top-10: _(none)_")
  }
  if (movedOut.length) {
    lines.push(
      `- Moved out of top-10: ${movedOut
        .map((id) => `\`${id}\``)
        .join(", ")}`,
    )
  } else {
    lines.push("- Moved out of top-10: _(none)_")
  }
  lines.push("")

  lines.push("## Scout hit distribution")
  lines.push("")
  const smellRows = Object.entries(bySmellHits).sort(
    (a, b) => b[1] - a[1],
  )
  if (smellRows.length === 0) {
    lines.push("_No scout observations across the run._")
  } else {
    lines.push("| smell_hint | hits | weight |")
    lines.push("|---|---|---|")
    for (const [hint, count] of smellRows) {
      const weight =
        hint in config.smell_weights
          ? config.smell_weights[hint]
          : config.default_weight
      lines.push(`| ${hint} | ${count} | ${weight} |`)
    }
  }
  lines.push("")

  lines.push("## All tasks")
  lines.push("")
  lines.push("| # | id | priority | base | boost | scout_obs |")
  lines.push("|---|---|---|---|---|---|")
  for (let i = 0; i < rescored.length; i += 1) {
    const t = rescored[i]
    lines.push(
      `| ${i + 1} | \`${t.id}\` | ${t.priority.toFixed(
        4,
      )} | ${t.base_priority.toFixed(4)} | +${t.scout_boost.toFixed(
        4,
      )} | ${t.scout_observations_count} |`,
    )
  }
  lines.push("")

  // Suppress unused-var lint while keeping the parameter list explicit.
  void inputTasks

  return lines.join("\n")
}
