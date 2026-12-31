import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WatchedFolder } from "@pond/schema/db";
import { afterEach, beforeEach, expect, it } from "vitest";
import { addWatchedFolder } from "../../core/watched-folders";
import type { WatchedFolderEdit } from "../../core/watched-folders";
import { undoFailedEdits } from "./edit";
import { createAutoImportWorker } from "./worker";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "circe-watched-folders-"));
});
afterEach(() => rm(root, { recursive: true, force: true }));

it("stops importing from a watched folder that another folder replaced", async () => {
  const library = join(root, "Library.pond");
  const directory = join(root, "Inspiration");
  await mkdir(library);
  await mkdir(directory);
  const imported: Array<string> = [];
  const worker = await createAutoImportWorker({
    directory,
    checkpointPath: join(library, "checkpoints.json"),
    seenPath: join(library, "seen.json"),
    mode: "copy",
    stableMs: 0,
    async ingest({ path }) {
      imported.push(await readFile(path, "utf8"));
      return { ok: true, id: "save" };
    },
    async trash() {},
  });
  await writeFile(join(directory, "first.txt"), "first");
  await worker.scan();
  await worker.scan();
  expect(imported).toEqual(["first"]);

  await rename(directory, join(root, "Elsewhere"));
  await mkdir(directory);
  await writeFile(join(directory, "second.txt"), "second");
  await worker.scan();
  await worker.scan();
  expect(imported).toEqual(["first"]);
  await worker.stop();
});

it("takes back an edit whose folders can't be watched", async () => {
  let folders: ReadonlyArray<WatchedFolder> = [];
  let broken = true;
  const edit = undoFailedEdits(
    async <Result>(
      change: (
        current: ReadonlyArray<WatchedFolder>,
      ) => WatchedFolderEdit<Result>,
    ) => {
      const next = change(folders);
      ({ folders } = next);
      if (broken) {
        broken = false;
        throw new Error("unreadable checkpoints");
      }
      return next.result;
    },
  );
  await expect(
    edit((current) => addWatchedFolder(current, root)),
  ).rejects.toThrow("unreadable checkpoints");
  expect(folders).toEqual([]);
});
