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
  "collect_signals.py",
)
const GRAPH_NAME = "module_graph.json"
const OUTPUT_NAME = "raw_signals.json"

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
    "Collect deterministic per-module radon signals (LOC, cyclomatic complexity, maintainability index) for a Python project. " +
    "Reads aggregation_depth and the canonical module list from module_graph.json (build_graph must run first). " +
    "Writes raw_signals.json into the current run folder. " +
    "Returns a small JSON summary; the full per-module data stays on disk.",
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
        "Top-level Python package names that match the ones used to build the graph (e.g. ['flask']).",
      ),
  },
  async execute(args, ctx) {
    const root = await findProjectRoot(
      ctx as { worktree?: string; directory?: string },
      import.meta.url,
    )
    const { runId, runDir } = await readCurrentRunDir(root)

    const graphPath = path.join(runDir, GRAPH_NAME)
    try {
      await fs.access(graphPath)
    } catch {
      throw new Error(
        `Prerequisite missing: ${graphPath}. Run build_graph first to produce module_graph.json.`,
      )
    }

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
      throw new Error(`signals script missing: ${script}`)
    }

    const py = venvPython(root)
    try {
      await fs.access(py)
    } catch {
      throw new Error(
        `skill venv missing at ${py}. Run: py -3.11 -m venv .opencode/.venv && .opencode/.venv/Scripts/python.exe -m pip install grimp networkx radon`,
      )
    }

    const cliArgs = [
      script,
      projectRoot,
      ...args.packages,
      `--graph=${graphPath}`,
    ]

    const result = await run(py, cliArgs)
    if (result.code !== 0) {
      const tail = result.stderr.trim().split(/\r?\n/).slice(-10).join("\n")
      throw new Error(
        `python signals script exited with code=${result.code} signal=${result.signal}.\nstderr (tail):\n${tail}`,
      )
    }

    const target = path.join(runDir, OUTPUT_NAME)
    await fs.writeFile(target, result.stdout, "utf8")

    let summary: Record<string, unknown> = {}
    try {
      const parsed = JSON.parse(result.stdout) as {
        aggregation_depth?: number
        graph_module_count?: number
        modules?: Record<string, unknown>
        totals?: Record<string, unknown>
        packages?: string[]
      }
      summary = {
        aggregation_depth: parsed.aggregation_depth,
        graph_module_count: parsed.graph_module_count,
        signals_module_count: parsed.modules
          ? Object.keys(parsed.modules).length
          : undefined,
        ...(parsed.totals ?? {}),
        packages: parsed.packages,
      }
    } catch {
      summary = { warning: "could not parse signals JSON for summary" }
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
