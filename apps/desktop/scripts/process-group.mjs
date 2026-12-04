import { execFileSync, spawn } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

/** Whether any process in the group is still running rather than already exiting. */
function groupHasLiveMember(pgid) {
  const rows = execFileSync("ps", ["-A", "-o", "pgid=,stat="], {
    encoding: "utf8",
  });
  return rows
    .split("\n")
    .map((row) => row.trim().split(/\s+/))
    .some(
      ([group, state]) => Number(group) === pgid && !state?.startsWith("Z"),
    );
}

/** Own the launcher and its descendants until fixture cleanup has finished. */
export function spawnProcessGroup(command, args, options) {
  if (process.platform === "win32")
    throw new Error("Process-group fixtures require a Unix host.");
  const child = spawn(command, args, { ...options, detached: true });
  const closed = new Promise((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  const signal = (value) => {
    if (!child.pid) return;
    try {
      process.kill(-child.pid, value);
    } catch (error) {
      const code = error instanceof Error && "code" in error && error.code;
      if (code === "ESRCH") return;
      // macOS refuses to signal a group whose last members are already exiting.
      if (code === "EPERM" && !groupHasLiveMember(child.pid)) return;
      throw error;
    }
  };
  return {
    child,
    async stop(graceMs = 5000) {
      signal("SIGTERM");
      await Promise.race([closed, pause(graceMs)]);
      // The launcher may exit before Chromium's last profile writer does.
      signal("SIGKILL");
      await closed;
    },
  };
}
