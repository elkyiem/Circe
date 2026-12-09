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

function errorCode(error) {
  return error instanceof Error && "code" in error ? error.code : undefined;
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
  const signal = async (value) => {
    if (!child.pid) return;
    /** macOS refuses to signal a group while its last members are exiting, so wait for them to finish. */
    for (let attempt = 0; ; attempt += 1) {
      try {
        process.kill(-child.pid, value);
        return;
      } catch (error) {
        const code = errorCode(error);
        if (code === "ESRCH") return;
        if (code !== "EPERM") throw error;
        if (!groupHasLiveMember(child.pid)) return;
        if (attempt >= 50) throw error;
        await pause(100);
      }
    }
  };
  return {
    child,
    async stop(graceMs = 5000) {
      await signal("SIGTERM");
      await Promise.race([closed, pause(graceMs)]);
      // The launcher may exit before Chromium's last profile writer does.
      await signal("SIGKILL");
      await closed;
    },
  };
}
