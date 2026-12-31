import { dirname } from "node:path";
import log from "electron-log/main.js";
import { createAutoImportWorker as createPondWorker } from "../../core/auto-import-worker";
import type { AutoImportWorkerOptions } from "../../core/auto-import-worker";
import { autoImportLocation } from "./location";

/**
 * Circé: Pond's worker, which skips a scan when a link starts to point into the Library
 * or another folder takes the watched path. Checkpoints sit at the root of the Library.
 */
export async function createAutoImportWorker(options: AutoImportWorkerOptions) {
  const worker = await createPondWorker(options);
  let known: { dev: number; ino: number } | null = null;
  let reported = "";
  return {
    stop: () => worker.stop(),
    async scan() {
      try {
        const found = await autoImportLocation(
          options.directory,
          dirname(options.checkpointPath),
        );
        known ??= found;
        if (found.dev !== known.dev || found.ino !== known.ino) {
          throw new Error("The watched folder was replaced. Choose it again.");
        }
      } catch (error) {
        const message = String(error);
        if (message !== reported) {
          log.warn("[pond auto-import] watched folder skipped", error);
        }
        reported = message;
        return;
      }
      reported = "";
      await worker.scan();
    },
  };
}
