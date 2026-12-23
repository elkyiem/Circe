import type { QueryResult } from "../../shared/query-contracts";
import type { WebQueryName } from "../../shared/web-capabilities";
import { WEB_QUERY_ACCESS } from "../../shared/web-capabilities";
import { WebQueryRequestSchema } from "../../shared/web-contracts";
import { noteLockUsed } from "../core/note-lock/idle";
import { undoRevision } from "../core/undo";
import { accountsQueries } from "../ipc/queries/accounts";
import { agentQueries } from "../ipc/queries/agent";
import { apiTokensQueries } from "../ipc/queries/api-tokens";
import { arenaLinkQueries } from "../ipc/queries/arena-links";
import { bulkQueries } from "../ipc/queries/bulk";
import { canvasesQueries } from "../ipc/queries/canvases";
import { conversionQueries } from "../ipc/queries/conversion";
import { downloaderQueries } from "../ipc/queries/downloader";
import { downloadsQueries } from "../ipc/queries/downloads";
import { enrichmentQueries } from "../ipc/queries/enrichment";
import { excerptsQueries } from "../ipc/queries/excerpts";
import { exploreQueries } from "../ipc/queries/explore";
import { fishQueries } from "../ipc/queries/fish";
import { fishMcpQueries } from "../ipc/queries/fish-mcp";
import { foldersQueries } from "../ipc/queries/folders";
import { inspectQueries } from "../ipc/queries/inspect";
import { libraryQueries } from "../ipc/queries/library";
import { libraryHealthQueries } from "../ipc/queries/library-health";
import { libraryRepairQueries } from "../ipc/queries/library-repairs";
import { mediaUnderstandingQueries } from "../ipc/queries/media-understanding";
import { memoryQueries } from "../ipc/queries/memory";
import { notificationQueries } from "../ipc/queries/notifications";
import { queueQueries } from "../ipc/queries/queue";
import { rulesQueries } from "../ipc/queries/rules";
import { savedViewsQueries } from "../ipc/queries/saved-views";
import { savesQueries } from "../ipc/queries/saves";
import { settingsQueries } from "../ipc/queries/settings";
import { shareLinkQueries } from "../ipc/queries/share-links";
import { sourcesQueries } from "../ipc/queries/sources";
import { syncHistoryQueries } from "../ipc/queries/sync-history";
import { tagGroupsQueries } from "../ipc/queries/tag-groups";
import { tagsQueries } from "../ipc/queries/tags";
import { transferJobsQueries } from "../ipc/queries/transfer-jobs";
import { updateQueries } from "../ipc/queries/updates";
import { watchesQueries } from "../ipc/queries/watches";
import { libraryId } from "../paths";
import { updateWebCanvas } from "./canvases";
import { WebRequestError } from "./errors";
import { webExcerptMedia } from "./excerpts";
import { runWebWrite } from "./web-write";

const handlers = {
  ...arenaLinkQueries,
  ...apiTokensQueries,
  ...libraryRepairQueries,
  ...libraryHealthQueries,
  ...enrichmentQueries,
  ...fishQueries,
  ...fishMcpQueries,
  ...inspectQueries,
  ...transferJobsQueries,
  ...syncHistoryQueries,
  ...sourcesQueries,
  ...mediaUnderstandingQueries,
  ...conversionQueries,
  ...bulkQueries,
  ...agentQueries,
  "saves.mediaTiming": inspectQueries["saves.mediaTiming"],
  ...accountsQueries,
  ...canvasesQueries,
  ...notificationQueries,
  ...rulesQueries,
  ...shareLinkQueries,
  ...downloaderQueries,
  ...downloadsQueries,
  ...foldersQueries,
  ...libraryQueries,
  ...queueQueries,
  ...savedViewsQueries,
  ...savesQueries,
  ...settingsQueries,
  ...tagGroupsQueries,
  ...tagsQueries,
  ...watchesQueries,
  ...updateQueries,
  ...exploreQueries,
  ...excerptsQueries,
  ...memoryQueries,
};

/** Using a locked Note from a browser counts as using the computer, so the host's idle timer keeps it open. */
const NOTE_LOCK_USES = new Set<WebQueryName>([
  "saves.createLockPassword",
  "saves.unlockNotes",
  "saves.lockNote",
  "saves.readNote",
  "saves.writeNote",
]);

export async function runWebQuery(
  request: ReturnType<typeof WebQueryRequestSchema.parse>,
): Promise<{ value: QueryResult<WebQueryName>; revision: number | undefined }> {
  const {
    name,
    params,
    libraryId: expectedLibrary,
  } = WebQueryRequestSchema.parse(request);
  if (NOTE_LOCK_USES.has(name)) noteLockUsed();
  if (
    name === "arenaLinks.convert" ||
    name === "saves.splitAll" ||
    name === "libraryRepairs.preview" ||
    name === "libraryRepairs.apply" ||
    name === "libraryRepairs.cancel" ||
    /**
     * Publishing uploads to the Share Host for as long as the network takes,
     * and cancelling an apply must not queue behind the writes it stops.
     */
    name === "shareLinks.publish" ||
    name === "shareLinks.update" ||
    name === "shareLinks.stop" ||
    name === "rules.cancelApply" ||
    /** A switch waiting on iCloud Drive holds the Library; its cancel must reach it. */
    name === "library.switchCancel"
  ) {
    if (expectedLibrary !== libraryId())
      throw new WebRequestError(
        "The active Library changed. Reload before editing.",
      );
    /**
     * The job owns its full lifetime and its recoverable commits. Control calls
     * must stay outside that mutation queue so cancellation cannot wait on itself.
     */
    return { value: await handlers[name](params), revision: undefined };
  }
  if (WEB_QUERY_ACCESS[name] === "write") {
    const write = async () => {
      if (expectedLibrary !== libraryId())
        throw new WebRequestError(
          "The active Library changed. Reload before editing.",
        );
      const value =
        name === "canvases.update"
          ? updateWebCanvas(params ?? {})
          : await handlers[name](
              name === "excerpts.createMedia"
                ? webExcerptMedia(params)
                : params,
            );
      return { value, revision: undoRevision() };
    };
    return runWebWrite(name, write);
  }
  return { value: await handlers[name](params), revision: undefined };
}
