import log from "electron-log/main.js";

interface FolderIdentity {
  dev: number;
  ino: number;
}

/** Resolves links to the folder on disk, and throws when it overlaps the Library. */
export type LocateFolder = (
  path: string,
  library: string,
) => Promise<FolderIdentity>;

interface ScanningWorker {
  scan(): Promise<void>;
  stop(): Promise<void>;
}

/** Circé: a link can start to point into the Library, or another folder can take the watched path. */
export async function guardReplacedFolder(
  starting: Promise<ScanningWorker>,
  locate: () => Promise<FolderIdentity> | undefined,
): Promise<ScanningWorker> {
  const worker = await starting;
  let known: FolderIdentity | null = null;
  let reported = "";
  return {
    stop: () => worker.stop(),
    async scan() {
      try {
        const found = await locate();
        if (!found) return;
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
