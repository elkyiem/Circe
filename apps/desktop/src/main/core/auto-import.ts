import { shell } from "electron";
import log from "electron-log/main.js";
import { libraryRoot } from "../paths";
import {
  autoImportLocation,
  LibraryOverlapError,
} from "./auto-import-location";
import { claimLoggedImports } from "./auto-import-owners";
import { createAutoImport } from "./auto-import-runtime";
import { emitFeedback } from "./feedback";
import { libraryAccess } from "./library-access";
import { createManualSave } from "./manual-import";
import { getPrefs, setPrefs } from "./prefs";
import { addWatchedFolder, moveWatchedFolder } from "./watched-folders";
import type { MoveWatchedFolderResult } from "./watched-folders";

const autoImport = createAutoImport({
  libraryRoot,
  async readFolders() {
    return (await getPrefs()).autoImport.folders;
  },
  async writeFolders(folders) {
    await setPrefs({ autoImport: { folders: [...folders] } });
  },
  ingest: (input) =>
    createManualSave({
      filePaths: [input.path],
      sourceId: input.sourceId,
      accountId: input.folderId,
      importedFrom: "watched-folder",
      inboxChannel: "watches",
    }),
  trash: (path) => shell.trashItem(path),
  imported: () => emitFeedback("autoImport"),
  locate: autoImportLocation,
  track: (work) => libraryAccess.run(work),
});
let quitting = false;

export async function startAutoImport(): Promise<void> {
  if (quitting) return;
  await autoImport.start();
  try {
    await claimLoggedImports((await autoImport.status()).folders);
  } catch (error) {
    log.warn("[pond auto-import] owning earlier imports failed", error);
  }
}

export const stopAutoImport = autoImport.stop;
export async function shutdownAutoImport(): Promise<void> {
  quitting = true;
  await autoImport.close();
}
export const autoImportStatus = autoImport.status;
export const editWatchedFolders = autoImport.edit;

/**
 * Watches a picked folder, or points the folder `id` at it. Circé: links are
 * followed first, since a watcher can move the files it finds.
 */
export async function watchFolder(
  path: string,
  id?: string,
): Promise<MoveWatchedFolderResult> {
  const library = libraryRoot();
  try {
    await autoImportLocation(path, library);
  } catch (error) {
    if (error instanceof LibraryOverlapError)
      return { ok: false, reason: "library" };
    throw error;
  }
  return editWatchedFolders<MoveWatchedFolderResult>((folders) =>
    id
      ? moveWatchedFolder(folders, id, path, { library })
      : addWatchedFolder(folders, path, { library }),
  );
}
