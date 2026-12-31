import log from "electron-log/main.js";
import { serializeLocationChange } from "../ipc/queries/location-change-queue";
import { stopAllMessages } from "./agent/chat";
import { startAutoImport, stopAutoImport } from "./auto-import";
import { libraryAccess } from "./library-access";
import { startStorageWatcher, stopStorageWatcher } from "./storage-watcher";

async function stopLibraryUsers(): Promise<void> {
  const [
    { stopEnrichmentOwner },
    { conversionJobs },
    { cancelAllLibraryRepairs },
  ] = await Promise.all([
    import("./enrichment-owner"),
    import("./conversion-jobs"),
    import("./library-repair-jobs"),
  ]);
  stopEnrichmentOwner();
  stopAllMessages();
  await Promise.all([
    stopAutoImport(),
    stopStorageWatcher(),
    conversionJobs.cancelAll(),
    cancelAllLibraryRepairs(),
  ]);
}

function resumeLibraryUsers(): void {
  void startStorageWatcher().catch((cause: unknown) =>
    log.warn("[pond] storage watcher resume failed", cause),
  );
  void startAutoImport().catch((cause: unknown) =>
    log.warn("[pond] watched folder resume failed", cause),
  );
  void import("./enrichment-owner")
    .then(({ startEnrichmentOwner }) => startEnrichmentOwner())
    .catch((cause: unknown) =>
      log.error("[pond] enrichment resume failed", cause),
    );
}

/**
 * Circé: changes the open Library once every request that uses it has ended, and
 * refuses new ones meanwhile. Takes its turn in Pond's queue of location changes.
 */
export function changeOpenLibrary<T>(operation: () => Promise<T>): Promise<T> {
  /** The request that asks for the change can't count itself among those it waits for. */
  libraryAccess.releaseCurrent();
  return serializeLocationChange(() =>
    libraryAccess
      .transition({
        prepare: stopLibraryUsers,
        operation,
        keepClosed: () => false,
      })
      .finally(resumeLibraryUsers),
  );
}
