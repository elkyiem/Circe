import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createWebFolderTree } from "./folder-import";
import { createWebUploads } from "./uploads";

const roots: Array<string> = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

it("assembles a Zotero data directory from uploads and removes it after the import", async () => {
  const root = await mkdtemp(join(tmpdir(), "circe-zotero-upload-"));
  roots.push(root);
  const uploads = createWebUploads(join(root, "uploads"));
  const stage = async (path: string, bytes: string) => ({
    path,
    token: (
      await uploads.put(
        new Request("http://fixture", { method: "PUT", body: bytes }),
        path.split("/").at(-1) ?? "file",
        "library",
      )
    ).token,
  });
  const files = await Promise.all([
    stage("Zotero/zotero.sqlite", "database"),
    stage("Zotero/storage/KEY1/paper.pdf", "pdf"),
  ]);
  const assemble = createWebFolderTree({
    root: join(root, "work"),
    name: "zotero-import",
    uploads,
    label: "Zotero data directory",
  });
  let seen: Array<string> = [];
  const result = await assemble(files, "library", async (tree) => {
    seen = [
      await readFile(join(tree, "zotero.sqlite"), "utf8"),
      await readFile(join(tree, "storage", "KEY1", "paper.pdf"), "utf8"),
    ];
    return "imported";
  });
  expect(result).toBe("imported");
  expect(seen).toEqual(["database", "pdf"]);
  expect(await readdir(join(root, "work"))).toEqual([]);
});

it("refuses uploads from more than one folder", async () => {
  const root = await mkdtemp(join(tmpdir(), "circe-zotero-upload-"));
  roots.push(root);
  const assemble = createWebFolderTree({
    root: join(root, "work"),
    name: "zotero-import",
    uploads: createWebUploads(join(root, "uploads")),
    label: "Zotero data directory",
  });
  await expect(
    assemble(
      [
        { path: "A/zotero.sqlite", token: "t1" },
        { path: "B/storage/K/x.pdf", token: "t2" },
      ],
      "library",
      async () => "imported",
    ),
  ).rejects.toThrow("Choose one Zotero data directory folder");
});
