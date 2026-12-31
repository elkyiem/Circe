import { isDeepStrictEqual } from "node:util";
import type { WatchedFolder } from "@pond/schema/db";
import log from "electron-log/main.js";
import type { WatchedFolderEdit } from "../../core/watched-folders";

type EditFolders = <Result>(
  change: (folders: ReadonlyArray<WatchedFolder>) => WatchedFolderEdit<Result>,
) => Promise<Result>;

/** Circé: an edit whose folders can't be watched is taken back, unless another came after it. */
export function undoFailedEdits(edit: EditFolders): EditFolders {
  return async (change) => {
    let before: ReadonlyArray<WatchedFolder> = [];
    let after: ReadonlyArray<WatchedFolder> = [];
    try {
      return await edit((folders) => {
        const next = change(folders);
        before = folders;
        after = next.folders;
        return next;
      });
    } catch (error) {
      await edit((folders) => ({
        folders: isDeepStrictEqual(folders, after) ? before : folders,
        result: null,
      })).catch((cause: unknown) =>
        log.warn("[pond auto-import] restoring folders failed", cause),
      );
      throw error;
    }
  };
}
