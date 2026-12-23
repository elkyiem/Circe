import type { WatchedFolder } from "@pond/schema/db";
import type { QueryResult } from "../../shared/query-contracts";
import { WebWatchedFolderRequestSchema } from "../../shared/web-watched-folder-contracts";
import type { WebWatchedFolderRequest } from "../../shared/web-watched-folder-contracts";
import {
  removeWatchedFolder,
  updateWatchedFolder,
} from "../core/watched-folders";
import type {
  MoveWatchedFolderResult,
  WatchedFolderEdit,
} from "../core/watched-folders";
import { WebRequestError } from "./errors";
import type { createHostLocations } from "./host-locations";

/** Watch control drains native scans without holding their mutation queue. */
export function createWebWatchedFolder(dependencies: {
  locations: ReturnType<typeof createHostLocations>;
  libraryId(): string;
  read(): Promise<ReadonlyArray<WatchedFolder>>;
  watch(path: string, id?: string): Promise<MoveWatchedFolderResult>;
  edit(
    change: (
      folders: ReadonlyArray<WatchedFolder>,
    ) => WatchedFolderEdit<boolean>,
  ): Promise<boolean>;
}) {
  const change = async (
    edit: Parameters<typeof dependencies.edit>[0],
  ): Promise<QueryResult<"autoImport.set">> =>
    (await dependencies.edit(edit))
      ? { ok: true }
      : { ok: false, reason: "missing" };
  return async (
    raw: WebWatchedFolderRequest,
    expected: string,
    session: string,
  ) => {
    const input = WebWatchedFolderRequestSchema.parse(raw);
    if (expected !== dependencies.libraryId())
      throw new WebRequestError(
        "The active Library changed. Reload before changing its watched folders.",
      );
    const scope = { library: expected, session };
    if (input.name === "autoImport.reveal") {
      const folder = (await dependencies.read()).find(
        ({ id }) => id === input.params.id,
      );
      if (!folder) return { ok: false, reason: "missing" };
      return {
        ok: true,
        location: await dependencies.locations.known(
          folder.path,
          "inspect",
          scope,
        ),
      };
    }
    if (input.name === "autoImport.set") {
      const { id, ...patch } = input.params;
      return change((folders) => updateWatchedFolder(folders, id, patch));
    }
    if (input.name === "autoImport.remove")
      return change((folders) => removeWatchedFolder(folders, input.params.id));
    const path = await dependencies.locations.parent(
      input.params.folder,
      "watch",
      scope,
    );
    try {
      const result = await dependencies.watch(path, input.params.id);
      return result.ok ? result : { ok: false, reason: result.reason };
    } catch (error) {
      throw new WebRequestError(
        error instanceof Error
          ? error.message
          : "Could not update the watched folders.",
        422,
      );
    }
  };
}
