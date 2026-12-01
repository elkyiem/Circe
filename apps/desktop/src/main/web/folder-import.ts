import { link, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { mapConcurrent } from "../../shared/map-concurrent";
import { createPrivateWorkDirectories } from "../lib/private-work-directories";
import type { WorkPurpose } from "../lib/private-work-directories";
import { WebRequestError } from "./errors";
import type { createWebUploads } from "./uploads";

/**
 * Assembles only granted visiting-device uploads into one private folder, runs the native import on it, then removes it.
 * @remarks Every file must sit under one chosen folder, with names that stay distinct on a case-insensitive disk.
 */
export function createWebFolderTree(input: {
  root: string;
  name: WorkPurpose;
  uploads: Pick<ReturnType<typeof createWebUploads>, "get">;
  /** The folder the person chose, such as "Eagle Library". */
  label: string;
}) {
  const work = createPrivateWorkDirectories(input.root, input.name);
  return async <T>(
    files: ReadonlyArray<{ token: string; path: string }>,
    library: string,
    run: (tree: string) => Promise<T>,
  ): Promise<T> => {
    const roots = new Set(files.map((file) => file.path.split("/")[0]));
    const paths = files.map((file) => file.path.split("/").slice(1).join("/"));
    if (
      roots.size !== 1 ||
      paths.some((path) => !path) ||
      new Set(paths.map((path) => path.normalize("NFC").toLowerCase())).size !==
        paths.length
    )
      throw new WebRequestError(
        `Choose one ${input.label} folder with distinct file names.`,
        422,
      );
    const staged = await mapConcurrent(files, 8, (file) =>
      input.uploads.get(file.token, library),
    );
    const directory = await work.create();
    try {
      const tree = join(directory, "library");
      await mkdir(tree, { mode: 0o700 });
      await mapConcurrent(staged, 8, async (file, index) => {
        const path = paths[index];
        if (!path)
          throw new WebRequestError(
            `Choose a complete ${input.label} folder.`,
            422,
          );
        const destination = join(tree, path);
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        await link(file.path, destination);
      });
      return await run(tree);
    } finally {
      await work.remove(directory);
    }
  };
}
