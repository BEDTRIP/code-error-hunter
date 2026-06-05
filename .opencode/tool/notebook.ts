import { tool } from "@opencode-ai/plugin"
import path from "node:path"
import fs from "node:fs/promises"
import {
  findProjectRoot,
  runsDirOf,
  readCurrentRunDir,
} from "./lib/root.ts"

const CURRENT_FILE = ".current"

// Files produced by deterministic tools (build_graph, collect_signals,
// plan_tasks, ...). notebook.write/read/list refuse to overwrite them — only
// the originating tool may produce/replace these. This prevents the LLM from
// silently substituting hand-edited content for a tool's output.
const DETERMINISTIC_ARTIFACTS = new Set<string>([
  "module_graph.json",
  "raw_signals.json",
  "tasks.json",
  "plan.md",
  "triage_draft.json",
  "triage_rejected.md",
])

function pad(n: number): string {
  return n.toString().padStart(2, "0")
}

function newRunId(date = new Date()): string {
  const y = date.getFullYear()
  const m = pad(date.getMonth() + 1)
  const d = pad(date.getDate())
  const hh = pad(date.getHours())
  const mm = pad(date.getMinutes())
  return `task_${y}${m}${d}_${hh}${mm}`
}

function resolveSafe(runDir: string, filename: string): string {
  const target = path.resolve(runDir, filename)
  const rel = path.relative(runDir, target)
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(
      `path traversal blocked: '${filename}' resolves outside the run folder`,
    )
  }
  return target
}

async function listFilesRecursive(
  root: string,
  prefix = "",
): Promise<string[]> {
  let entries: import("node:fs").Dirent[]
  try {
    entries = await fs.readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const e of entries) {
    if (e.name.startsWith(".")) continue
    const rel = prefix ? path.join(prefix, e.name) : e.name
    if (e.isDirectory()) {
      out.push(...(await listFilesRecursive(path.join(root, e.name), rel)))
    } else {
      out.push(rel.replaceAll("\\", "/"))
    }
  }
  return out
}

export default tool({
  description:
    "Read/write artifacts inside the current code-error-hunter run folder (.opencode/runs/<RUN_ID>/). " +
    "Always call action='init' first to create a fresh run; subsequent calls use the run id stored in .opencode/runs/.current. " +
    "All paths are confined to the run folder; path traversal is blocked.",
  args: {
    action: tool.schema
      .enum(["init", "write", "read", "list", "current"])
      .describe(
        "init: create a fresh run folder. write: save a file. read: read a file. list: list files. current: return the active run id and dir without touching anything.",
      ),
    filename: tool.schema
      .string()
      .optional()
      .describe("Required for write/read. Relative to the run folder."),
    content: tool.schema
      .string()
      .optional()
      .describe("Required for write."),
  },
  async execute(args, ctx) {
    const root = await findProjectRoot(
      ctx as { worktree?: string; directory?: string },
      import.meta.url,
    )
    const runsDir = runsDirOf(root)
    await fs.mkdir(runsDir, { recursive: true })

    if (args.action === "init") {
      let id = newRunId()
      let runDir = path.join(runsDir, id)
      let suffix = 0
      while (true) {
        try {
          await fs.mkdir(runDir, { recursive: false })
          break
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
          suffix += 1
          id = `${newRunId()}_${suffix}`
          runDir = path.join(runsDir, id)
        }
      }
      await fs.writeFile(path.join(runsDir, CURRENT_FILE), id, "utf8")
      return JSON.stringify({ run_id: id, run_dir: runDir }, null, 2)
    }

    const { runId, runDir } = await readCurrentRunDir(root)

    if (args.action === "current") {
      return JSON.stringify({ run_id: runId, run_dir: runDir }, null, 2)
    }

    if (args.action === "write") {
      if (!args.filename) throw new Error("write requires filename")
      if (args.content === undefined) throw new Error("write requires content")
      const baseName = path.basename(args.filename)
      if (DETERMINISTIC_ARTIFACTS.has(baseName)) {
        throw new Error(
          `'${baseName}' is a deterministic artifact owned by a tool (e.g. build_graph, collect_signals). ` +
            `notebook will not overwrite it. If the file is wrong, re-run the tool that produces it.`,
        )
      }
      const target = resolveSafe(runDir, args.filename)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, args.content, "utf8")
      return `wrote ${target} (${Buffer.byteLength(args.content, "utf8")} bytes)`
    }

    if (args.action === "read") {
      if (!args.filename) throw new Error("read requires filename")
      const target = resolveSafe(runDir, args.filename)
      return await fs.readFile(target, "utf8")
    }

    if (args.action === "list") {
      const files = await listFilesRecursive(runDir)
      return files.length ? files.join("\n") : "(empty)"
    }

    throw new Error(`unknown action: ${args.action}`)
  },
})
