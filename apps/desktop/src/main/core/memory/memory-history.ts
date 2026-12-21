import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import log from "electron-log/main.js";
import { MEMORY_DIR } from "./format";

const run = promisify(execFile);

/** The commits are Circé's own, whoever's git config the machine has. */
const IDENTITY = [
  "-c",
  "user.name=Circé",
  "-c",
  "user.email=circe@localhost",
  "-c",
  "commit.gpgsign=false",
];

/**
 * Circé: commits `memory/` to a git repository of its own inside the
 * Library, created on the first write, so every change to memory can be read
 * with `git log` and taken back with `git revert`. Files edited in another
 * app since the last write ride along in the same commit. Memory is already
 * written when this runs, so a failure, such as git not being installed, is
 * logged and the write stands.
 */
export async function commitMemory(
  root: string,
  message: string,
): Promise<void> {
  const cwd = join(root, MEMORY_DIR);
  try {
    if (!(await stat(join(cwd, ".git")).catch(() => null))) {
      await run("git", ["init", "--quiet"], { cwd });
    }
    await run("git", ["add", "--all"], { cwd });
    const { stdout } = await run("git", ["status", "--porcelain"], { cwd });
    if (!stdout.trim()) return;
    await run("git", [...IDENTITY, "commit", "--quiet", "-m", message], {
      cwd,
    });
  } catch (cause) {
    log.warn("[pond memory] memory wasn't committed", cause);
  }
}
