import path from "node:path"
import fs from "node:fs/promises"
import { fileURLToPath } from "node:url"

const SKILL_MARKER = path.join(
  ".opencode",
  "skills",
  "code-error-hunter",
  "SKILL.md",
)

const RUNS_REL = ".opencode/runs"
const CURRENT_FILE = ".current"

async function isOurProjectRoot(dir: string): Promise<boolean> {
  try {
    const st = await fs.stat(path.join(dir, SKILL_MARKER))
    return st.isFile()
  } catch {
    return false
  }
}

async function climbForRoot(start: string): Promise<string | null> {
  let cur = path.resolve(start)
  while (true) {
    if (await isOurProjectRoot(cur)) return cur
    const parent = path.dirname(cur)
    if (parent === cur) return null
    cur = parent
  }
}

export async function findProjectRoot(
  ctx: { worktree?: string; directory?: string },
  selfFileUrl?: string,
): Promise<string> {
  const candidates: string[] = []
  const url = selfFileUrl ?? import.meta.url
  try {
    candidates.push(path.dirname(fileURLToPath(url)))
  } catch {
    // bundled runtime without import.meta.url; fall back to ctx hints
  }
  if (ctx.worktree) candidates.push(ctx.worktree)
  if (ctx.directory) candidates.push(ctx.directory)
  candidates.push(process.cwd())

  for (const start of candidates) {
    const found = await climbForRoot(start)
    if (found) return found
  }

  throw new Error(
    `could not locate project root: no ancestor of ${candidates.join(
      ", ",
    )} contains ${SKILL_MARKER}.`,
  )
}

export function runsDirOf(root: string): string {
  return path.join(root, RUNS_REL)
}

export async function readCurrentRunDir(root: string): Promise<{
  runId: string
  runDir: string
}> {
  const runsDir = runsDirOf(root)
  const raw = await fs.readFile(path.join(runsDir, CURRENT_FILE), "utf8").catch(
    () => "",
  )
  const id = raw.trim()
  if (!id) {
    throw new Error(
      `no active run; call notebook(action='init') first (no .current file at ${runsDir})`,
    )
  }
  return { runId: id, runDir: path.join(runsDir, id) }
}

export function venvPython(root: string): string {
  if (process.platform === "win32") {
    return path.join(root, ".opencode", ".venv", "Scripts", "python.exe")
  }
  return path.join(root, ".opencode", ".venv", "bin", "python")
}
