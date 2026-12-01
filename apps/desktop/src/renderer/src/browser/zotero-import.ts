import { WebZoteroImportSchema } from "@shared/web-files-contracts";
import { z } from "zod";
import { createBrowserFolderImport } from "./folder-import";
import type { FolderImportDevice } from "./folder-import";

/**
 * The Zotero import reads only the database and the files Zotero stores for attachments.
 * @remarks Backups, translators, styles and Zotero's pipes stay on the device.
 */
export function keepsZoteroFile(path: string): boolean {
  const inside = path.split("/").slice(1);
  if (inside.length === 1)
    return /^zotero\.sqlite(?:-wal|-shm)?$/.test(inside[0] ?? "");
  return inside[0] === "storage" && inside.length === 3;
}

export function createBrowserZoteroImport(input: FolderImportDevice) {
  return createBrowserFolderImport(input, {
    scheme: "iris-zotero",
    label: "Zotero data directory",
    maxFiles: 1_000_000,
    keep: (file) => keepsZoteroFile(file.webkitRelativePath),
    parse: (raw) => z.strictObject({ path: z.string() }).parse(raw),
    send: (files) => ({
      name: "saves.importZotero",
      params: WebZoteroImportSchema.parse({ files }),
    }),
  });
}
