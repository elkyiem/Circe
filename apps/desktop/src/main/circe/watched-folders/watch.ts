import { editWatchedFolders } from "../../core/auto-import";
import {
  addWatchedFolder,
  moveWatchedFolder,
} from "../../core/watched-folders";
import type { MoveWatchedFolderResult } from "../../core/watched-folders";
import { libraryRoot } from "../../paths";
import { autoImportLocation, LibraryOverlapError } from "./location";

/** Circé: whether a picked folder overlaps the Library once links are followed. */
export async function overlapsLibrary(path: string): Promise<boolean> {
  try {
    await autoImportLocation(path, libraryRoot());
    return false;
  } catch (error) {
    if (error instanceof LibraryOverlapError) return true;
    throw error;
  }
}

/** Watches a folder a browser picked, or points the folder `id` at it. */
export async function watchFolder(
  path: string,
  id?: string,
): Promise<MoveWatchedFolderResult> {
  if (await overlapsLibrary(path)) return { ok: false, reason: "library" };
  const library = libraryRoot();
  return editWatchedFolders<MoveWatchedFolderResult>((folders) =>
    id
      ? moveWatchedFolder(folders, id, path, { library })
      : addWatchedFolder(folders, path, { library }),
  );
}
