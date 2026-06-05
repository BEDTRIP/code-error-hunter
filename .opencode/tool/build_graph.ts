import { tool } from "@opencode-ai/plugin"
import path from "node:path"
import fs from "node:fs/promises"
import { spawn } from "node:child_process"
import {
  findProjectRoot,
  readCurrentRunDir,
  venvPython,
} from "./lib/root.ts"

const SCRIPT_REL = path.join(
  ".opencode",
  "tool",
  "scripts",
  "build_python_graph.py",
)
const OUTPUT_NAME = "module_graph.json"

interface SpawnResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
}

function run(cmd: string, args: string[]): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] })
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []
    child.stdout.on("data", (c) => stdoutChunks.push(c as Buffer))
    child.stderr.on("data", (c) => stderrChunks.push(c as Buffer))
    child.on("error", reject)
    child.on("close", (code, signal) =>
      resolve({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString("utf8"),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      }),
    )
  })
}

export default tool({
  description:
    "Build a Python module dependency graph for the given project using grimp + networkx. " +
    "Writes module_graph.json into the current run folder (an active run from notebook(action='init') is required). " +
    "Returns a small JSON summary (counts, top-level package names, output path); the full graph stays on disk.",
  args: {
    project_root: tool.schema
      .string()
      .describe(
        "Path to the project to analyze. Absolute, or relative to the skill workspace (e.g. 'playground/flask').",
      ),
    packages: tool.schema
      .array(tool.schema.string())
      .min(1)
      .describe(
        "Top-level Python package names that grimp should analyze (e.g. ['flask']). Must be importable from project_root or project_root/src.",
      ),
    aggregation_depth: tool.schema
      .number()
      .int()
      .min(1)
      .max(5)
      .optional()
      .describe(
        "Module aggregation depth. Default 3 (e.g. 'flask.json.tag' and 'flask.sansio.app' are visible). Use 2 for a coarser map of large projects.",
      ),
  },
  async execute(args, ctx) {
    const root = await findProjectRoot(
      ctx as { worktree?: string; directory?: string },
      import.meta.url,
    )
    const { runId, runDir } = await readCurrentRunDir(root)

    const projectRoot = path.isAbsolute(args.project_root)
      ? args.project_root
      : path.resolve(root, args.project_root)
    try {
      const st = await fs.stat(projectRoot)
      if (!st.isDirectory()) {
        throw new Error(`project_root is not a directory: ${projectRoot}`)
      }
    } catch {
      throw new Error(`project_root does not exist: ${projectRoot}`)
    }

    const script = path.join(root, SCRIPT_REL)
    try {
      await fs.access(script)
    } catch {
      throw new Error(`graph script missing: ${script}`)
    }

    const py = venvPython(root)
    try {
      await fs.access(py)
    } catch {
      throw new Error(
        `skill venv missing at ${py}. Run: py -3.11 -m venv .opencode/.venv && .opencode/.venv/Scripts/python.exe -m pip install grimp networkx`,
      )
    }

    const cliArgs = [script, projectRoot, ...args.packages]
    if (args.aggregation_depth !== undefined) {
      cliArgs.push(`--depth=${args.aggregation_depth}`)
    }

    const result = await run(py, cliArgs)
    if (result.code !== 0) {
      const tail = result.stderr.trim().split(/\r?\n/).slice(-10).join("\n")
      throw new Error(
        `python graph script exited with code=${result.code} signal=${result.signal}.\nstderr (tail):\n${tail}`,
      )
    }

    const target = path.join(runDir, OUTPUT_NAME)
    await fs.writeFile(target, result.stdout, "utf8")

    let summary: Record<string, unknown> = {}
    try {
      const parsed = JSON.parse(result.stdout) as {
        schema_version?: number
        module_count?: number
        edge_count?: number
        file_edge_count?: number
        cycle_count?: number
        cycles_truncated?: boolean
        scc_count?: number
        role_distribution?: Record<string, number>
        aggregation_depth?: number
        packages?: string[]
        metrics?: Record<
          string,
          { transitive_in_degree?: number; transitive_out_degree?: number }
        >
      }
      const firstMetric = parsed.metrics
        ? parsed.metrics[Object.keys(parsed.metrics)[0]]
        : undefined
      summary = {
        schema_version: parsed.schema_version,
        module_count: parsed.module_count,
        edge_count: parsed.edge_count,
        file_edge_count: parsed.file_edge_count,
        cycle_count: parsed.cycle_count,
        cycles_truncated: parsed.cycles_truncated,
        scc_count: parsed.scc_count,
        role_distribution: parsed.role_distribution,
        aggregation_depth: parsed.aggregation_depth,
        packages: parsed.packages,
        has_transitive_metrics:
          firstMetric !== undefined &&
          firstMetric.transitive_in_degree !== undefined,
      }
    } catch {
      summary = { warning: "could not parse graph JSON for summary" }
    }

    return JSON.stringify(
      {
        ok: true,
        run_id: runId,
        output: target,
        bytes: Buffer.byteLength(result.stdout, "utf8"),
        ...summary,
      },
      null,
      2,
    )
  },
})
