import { afterEach, expect, it } from "vitest";
import { createBrowserZoteroImport, keepsZoteroFile } from "./zotero-import";

afterEach(() => window.dispatchEvent(new Event("pagehide")));

it("keeps only the database and stored attachment files of a Zotero data directory", () => {
  expect(keepsZoteroFile("Zotero/zotero.sqlite")).toBe(true);
  expect(keepsZoteroFile("Zotero/zotero.sqlite-wal")).toBe(true);
  expect(keepsZoteroFile("Zotero/zotero.sqlite-shm")).toBe(true);
  expect(keepsZoteroFile("Zotero/storage/ABCD1234/paper.pdf")).toBe(true);
  expect(keepsZoteroFile("Zotero/zotero.sqlite.bak")).toBe(false);
  expect(keepsZoteroFile("Zotero/zotero.sqlite.1.bak")).toBe(false);
  expect(keepsZoteroFile("Zotero/translators/arXiv.js")).toBe(false);
  expect(keepsZoteroFile("Zotero/storage/ABCD1234/.zotero-ft-cache/x")).toBe(
    false,
  );
  expect(keepsZoteroFile("Zotero/pipes/zoteropipe")).toBe(false);
});

function file(path: string): File {
  const value = new File(["bytes"], path.split("/").at(-1) ?? "file");
  Object.defineProperty(value, "webkitRelativePath", { value: path });
  return value;
}

it("uploads only the kept files and sends them as one Zotero import", async () => {
  const uploaded: Array<string> = [];
  const removed: Array<string> = [];
  const requests: Array<unknown> = [];
  const client = createBrowserZoteroImport({
    pick: async () => [
      file("Zotero/zotero.sqlite"),
      file("Zotero/zotero.sqlite.bak"),
      file("Zotero/storage/KEY1/paper.pdf"),
      file("Zotero/styles/apa.csl"),
    ],
    upload: async (value) => {
      uploaded.push(value.webkitRelativePath);
      return `iris-upload:${crypto.randomUUID()}`;
    },
    remove: async (token) => {
      removed.push(token);
    },
    request: async (_path, body) => {
      requests.push(JSON.parse(body));
      return { ok: true };
    },
  });
  const picked = await client.pick();
  if (!("path" in picked) || !picked.path) throw new Error("not picked");
  await client.import({ path: picked.path });
  expect(uploaded.sort()).toEqual([
    "Zotero/storage/KEY1/paper.pdf",
    "Zotero/zotero.sqlite",
  ]);
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ name: "saves.importZotero" });
  expect(removed).toHaveLength(2);
});

it("refuses a folder with nothing Zotero can import", async () => {
  const client = createBrowserZoteroImport({
    pick: async () => [file("Documents/notes.txt")],
    upload: async () => "token",
    remove: async () => {},
    request: async () => ({ ok: true }),
  });
  await expect(client.pick()).rejects.toThrow(
    "Choose your Zotero data directory folder.",
  );
});
