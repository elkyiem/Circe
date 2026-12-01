import type { EagleImportProgress } from "@shared/saves-import-contracts";
import { WebEagleImportSchema } from "@shared/web-files-contracts";
import { z } from "zod";
import { createBrowserFolderImport } from "./folder-import";
import type { FolderImportDevice } from "./folder-import";

const EagleParams = z.strictObject({
  path: z.string(),
  dryRun: z.boolean().optional(),
  importShortcuts: z.boolean().optional(),
  progressId: z.string().optional(),
});

export function createBrowserEagleImport(
  input: FolderImportDevice & { progress(value: EagleImportProgress): void },
) {
  return createBrowserFolderImport(input, {
    scheme: "iris-eagle",
    label: "Eagle Library",
    maxFiles: 1_000_000,
    parse: (raw) => EagleParams.parse(raw),
    uploaded: (params, processed, total) => {
      if (params.progressId)
        input.progress({
          id: params.progressId,
          stage: "uploading",
          processed,
          total,
          imported: 0,
          skipped: 0,
          failed: 0,
        });
    },
    send: (files, params) => ({
      name: "saves.importEagleLibrary",
      params: WebEagleImportSchema.parse({
        files,
        dryRun: params.dryRun,
        importShortcuts: params.importShortcuts,
        progressId: params.progressId,
      }),
    }),
    retain: (params) => params.dryRun === true,
  });
}
