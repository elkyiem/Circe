import log from "electron-log/main.js";
import { openLibrary } from "../../db";
import { serializeLocationChange } from "../../ipc/queries/location-change-queue";
import { libraryAccess } from "./library-access";

/**
 * Circé: changes the open Library in Pond's queue of location changes, once no browser
 * request uses it. The enrichment window belongs to one Library, so it starts over.
 */
export function changeOpenLibrary<T>(operation: () => Promise<T>): Promise<T> {
  return serializeLocationChange(async () => {
    const { startEnrichmentOwner, stopEnrichmentOwner } =
      await import("../../core/enrichment-owner");
    /** A Library still opening at launch would otherwise finish after the next one is named. */
    await openLibrary().catch(() => null);
    stopEnrichmentOwner();
    try {
      return await libraryAccess.transition({ operation });
    } finally {
      void startEnrichmentOwner().catch((cause: unknown) =>
        log.error("[circe] enrichment resume failed", cause),
      );
    }
  });
}
