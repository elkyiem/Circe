import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  createLibraryBackup,
  restoreLibraryBackup,
} from "../../core/library-backup";
import { forkLibraryId } from "./restored-copy";

let root = "";
let source = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "circe-restored-copy-"));
  source = join(root, "Source.pond");
  await mkdir(join(source, "items"), { recursive: true });
  await writeFile(
    join(source, "metadata.json"),
    JSON.stringify({ id: "library", name: "Source" }),
  );
});
afterEach(() => rm(root, { recursive: true, force: true }));

it("gives a restored copy an id of its own and keeps the rest", async () => {
  const id = forkLibraryId(source);
  expect(id).not.toBe("library");
  expect(
    JSON.parse(await readFile(join(source, "metadata.json"), "utf8")),
  ).toEqual({ id, name: "Source" });
  expect((await readdir(source)).toSorted()).toEqual([
    "items",
    "metadata.json",
  ]);
});

it("rejects unresolved journals whose SQLite commit receipts are not portable", async () => {
  const destination = join(root, "Copy.pond");
  await mkdir(join(source, ".transactions", "unfinished"), { recursive: true });
  for (const copy of [createLibraryBackup, restoreLibraryBackup])
    await expect(copy({ source, destination })).rejects.toThrow(
      "unfinished transaction recovery",
    );
  expect(await readdir(root)).toEqual(["Source.pond"]);
});
