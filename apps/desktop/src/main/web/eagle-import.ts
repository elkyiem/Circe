import type { QueryInput, QueryResult } from "../../shared/query-contracts";
import type { EagleImportProgress } from "../../shared/saves-import-contracts";
import { WebEagleImportSchema } from "../../shared/web-files-contracts";
import { createWebFolderTree } from "./folder-import";
import type { createWebUploads } from "./uploads";

/** Assemble only granted visiting-device files; native import receives one private complete tree. */
export function createWebEagleImport(input: {
  root: string;
  uploads: Pick<ReturnType<typeof createWebUploads>, "get">;
  importLibrary(
    params: QueryInput<"saves.importEagleLibrary">,
    progress: (value: EagleImportProgress) => void,
  ): Promise<QueryResult<"saves.importEagleLibrary">>;
  progress: (value: EagleImportProgress) => void;
}) {
  const assemble = createWebFolderTree({
    root: input.root,
    name: "eagle-import",
    uploads: input.uploads,
    label: "Eagle Library",
  });
  return async (
    raw: ReturnType<typeof WebEagleImportSchema.parse>,
    library: string,
  ) => {
    const request = WebEagleImportSchema.parse(raw);
    return assemble(request.files, library, (tree) =>
      input.importLibrary(
        {
          path: tree,
          dryRun: request.dryRun,
          importShortcuts: request.importShortcuts,
          progressId: request.progressId,
        },
        input.progress,
      ),
    );
  };
}
