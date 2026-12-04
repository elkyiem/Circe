const assert = require("node:assert/strict");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const nodePath = require("node:path");
const { byCodeUnit, folderIdsOf, purge } = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

/** The smallest PDF a reader opens: one empty page. */
const PDF = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj
trailer<</Root 1 0 R>>
%%EOF
`;

/**
 * Writes a Zotero data directory with the tables the importer reads.
 * @remarks One journal article with an author, abstract, tag, child note and stored PDF, filed in a nested collection.
 * A backup and a translator sit next to it, the way a real data directory holds them.
 */
function zoteroDataDirectory(nonce) {
  const Database = require("better-sqlite3");
  const root = nodePath.join(
    mkdtempSync(nodePath.join(tmpdir(), "circe-e2e-zotero-")),
    `Zotero ${nonce}`,
  );
  mkdirSync(nodePath.join(root, "storage", "PDFKEY01"), { recursive: true });
  mkdirSync(nodePath.join(root, "translators"), { recursive: true });
  writeFileSync(nodePath.join(root, "storage", "PDFKEY01", "paper.pdf"), PDF);
  writeFileSync(nodePath.join(root, "translators", "arXiv.js"), "// fixture");
  writeFileSync(nodePath.join(root, "zotero.sqlite.bak"), "not a database");
  const db = new Database(nodePath.join(root, "zotero.sqlite"));
  db.exec(`
    CREATE TABLE libraries (libraryID INTEGER PRIMARY KEY, type TEXT);
    CREATE TABLE groups (groupID INTEGER, libraryID INTEGER, name TEXT);
    CREATE TABLE collections (collectionID INTEGER PRIMARY KEY, collectionName TEXT, parentCollectionID INTEGER, libraryID INTEGER);
    CREATE TABLE deletedCollections (collectionID INTEGER);
    CREATE TABLE collectionItems (collectionID INTEGER, itemID INTEGER);
    CREATE TABLE itemTypesCombined (itemTypeID INTEGER, typeName TEXT);
    CREATE TABLE items (itemID INTEGER PRIMARY KEY, libraryID INTEGER, key TEXT, itemTypeID INTEGER, dateAdded TEXT);
    CREATE TABLE deletedItems (itemID INTEGER);
    CREATE TABLE fieldsCombined (fieldID INTEGER, fieldName TEXT);
    CREATE TABLE baseFieldMappingsCombined (itemTypeID INTEGER, baseFieldID INTEGER, fieldID INTEGER);
    CREATE TABLE itemDataValues (valueID INTEGER, value);
    CREATE TABLE itemData (itemID INTEGER, fieldID INTEGER, valueID INTEGER);
    CREATE TABLE creators (creatorID INTEGER, firstName TEXT, lastName TEXT, fieldMode INTEGER);
    CREATE TABLE itemCreators (itemID INTEGER, creatorID INTEGER, orderIndex INTEGER);
    CREATE TABLE tags (tagID INTEGER, name TEXT);
    CREATE TABLE itemTags (itemID INTEGER, tagID INTEGER);
    CREATE TABLE itemNotes (itemID INTEGER, parentItemID INTEGER, note TEXT, title TEXT);
    CREATE TABLE itemAttachments (itemID INTEGER, parentItemID INTEGER, linkMode INTEGER, contentType TEXT, path TEXT);
    INSERT INTO libraries VALUES (1, 'user');
    INSERT INTO itemTypesCombined VALUES (1, 'journalArticle'), (2, 'note'), (3, 'attachment');
    INSERT INTO fieldsCombined VALUES (1, 'title'), (2, 'url'), (3, 'abstractNote'), (4, 'date');
  `);
  const insert = (sql, ...values) => db.prepare(sql).run(...values);
  insert(
    "INSERT INTO collections VALUES (1, ?, NULL, 1)",
    `E2E Zotero ${nonce}`,
  );
  insert("INSERT INTO collections VALUES (2, 'Methods', 1, 1)");
  insert(
    "INSERT INTO items VALUES (10, 1, 'ITEMKEY1', 1, '2024-03-05 06:07:08')",
  );
  insert(
    "INSERT INTO items VALUES (11, 1, 'NOTEKEY1', 2, '2024-03-05 06:07:09')",
  );
  insert(
    "INSERT INTO items VALUES (12, 1, 'PDFKEY01', 3, '2024-03-05 06:07:10')",
  );
  const field = (fieldId, valueId, value) => {
    insert("INSERT INTO itemDataValues VALUES (?, ?)", valueId, value);
    insert("INSERT INTO itemData VALUES (10, ?, ?)", fieldId, valueId);
  };
  field(1, 1, `E2E Zotero paper ${nonce}`);
  field(2, 2, `https://circe-zotero-fixture.invalid/${nonce}`);
  field(3, 3, `Abstract ${nonce}`);
  field(4, 4, "2023-07-14 July 14, 2023");
  insert("INSERT INTO creators VALUES (1, 'Ada', 'Lovelace', 0)");
  insert("INSERT INTO itemCreators VALUES (10, 1, 0)");
  insert("INSERT INTO tags VALUES (1, ?)", `e2e-zotero-${nonce}`.toLowerCase());
  insert("INSERT INTO itemTags VALUES (10, 1)");
  insert("INSERT INTO collectionItems VALUES (2, 10)");
  insert(
    "INSERT INTO itemNotes VALUES (11, 10, ?, 'Reading note')",
    `<div><p>Reading note ${nonce}</p></div>`,
  );
  insert(
    "INSERT INTO itemAttachments VALUES (12, 10, 0, 'application/pdf', 'storage:paper.pdf')",
  );
  db.close();
  return root;
}

/**
 * Imports a Zotero data directory through the New menu.
 * @remarks Desktop answers its native folder dialog; the browser answers its real folder chooser.
 */
async function importZoteroFromMenu(controls, directory, expected) {
  const { click, type, waitFor, mode, native } = controls;
  const { clickText } = createNavigation(controls);
  const open = async () => {
    await click('[aria-label="New"]');
    await waitFor("document.activeElement?.tagName === 'INPUT'");
    await type("Zotero");
    await clickText('[role="menuitem"]', "Import Zotero");
  };
  if (mode === "web") await controls.chooseFolder(directory, open);
  else {
    native.folderChoices.push(directory);
    await open();
  }
  await waitFor(
    `document.body.innerText.includes(${JSON.stringify(expected)})`,
    60_000,
  );
}

exports.zoteroDataDirectory = zoteroDataDirectory;
exports.importZoteroFromMenu = importZoteroFromMenu;

/** Pond 2.8.4.1 additions (upstream v2.8.4 and `main` after it). */
exports.upstream284Cases = [
  {
    id: "zotero.import-library-from-new-menu",
    queries: [
      "saves.pickZoteroLibrary",
      "saves.importZotero",
      "saves.list",
      "saves.get",
      "folders.list",
      "folders.memberships",
      "folders.delete",
    ],
    async verify(controls) {
      const { query, nonce, mode } = controls;
      const { navigate } = createNavigation(controls);
      // Start from a settled Library view; the previous scenario may leave Settings open.
      await navigate(
        "/",
        "document.querySelector('[data-library-search]') && document.querySelector('[aria-label=\"New\"]')",
      );
      const directory = zoteroDataDirectory(nonce);
      const title = `E2E Zotero paper ${nonce}`;
      let id = null;
      const importFromMenu = (expected) =>
        importZoteroFromMenu(controls, directory, expected);
      try {
        await importFromMenu("Imported 1 Save from Zotero");
        const row = (await query("saves.list", { limit: 10_000 })).find(
          (save) => save.title === title,
        );
        assert.ok(row, "The Zotero item became a Save.");
        // The New menu picked the folder and ran the import; the Save is the proof.
        controls.exercised("saves.pickZoteroLibrary", "saves.importZotero");
        id = row.id;
        const save = await query("saves.get", { id });
        assert.equal(save.source, "local");
        assert.equal(save.author, "Ada Lovelace");
        assert.equal(save.description, `Abstract ${nonce}`);
        // A Save with files keeps the Zotero note in its notes.
        assert.match(save.notes ?? "", new RegExp(`Reading note ${nonce}`));
        assert.ok(
          save.tags.includes(`e2e-zotero-${nonce}`.toLowerCase()),
          JSON.stringify(save.tags),
        );
        assert.ok(
          save.files.some((file) => /\.pdf$/i.test(file.path ?? file.name)),
          JSON.stringify(save.files),
        );
        const folders = await query("folders.list");
        const parent = folders.find(
          (folder) => folder.name === `E2E Zotero ${nonce}`,
        );
        const child = folders.find(
          (folder) =>
            folder.name === "Methods" && folder.parentId === parent?.id,
        );
        assert.ok(parent && child, "Collections became nested Folders.");
        assert.deepEqual(await folderIdsOf(query, id), [child.id]);
        await controls.snapshot(`${mode}-zotero-import`);

        // A second import of the same library recognises the item and adds nothing.
        await importFromMenu("Nothing new to import");
        const titled = (await query("saves.list", { limit: 10_000 })).filter(
          (save) => save.title === title,
        );
        assert.equal(titled.length, 1);
        return {
          importedFromMenu: true,
          nestedFolders: true,
          pdfAttached: true,
          reimportSkipped: true,
        };
      } finally {
        await purge(query, [id]);
        // Deleting the collection's Folder removes the nested one with it.
        for (const folder of await query("folders.list"))
          if (folder.name === `E2E Zotero ${nonce}` && !folder.parentId)
            await query("folders.delete", { id: folder.id });
        rmSync(nodePath.dirname(directory), { recursive: true, force: true });
      }
    },
  },
  {
    id: "inbox.file-into-several-folders",
    queries: [
      "folders.create",
      "folders.fileFromInbox",
      "folders.memberships",
      "folders.delete",
      "saves.quickAdd",
      "saves.get",
    ],
    async verify({ query, run, nonce }) {
      const created = [];
      let id = null;
      try {
        for (const name of ["Reading", "Archive"])
          created.push(
            await query("folders.create", { name: `E2E ${name} ${nonce}` }),
          );
        const added = await query("saves.quickAdd", {
          note: `E2E file from inbox ${nonce}`,
        });
        assert.equal(added.ok, true, JSON.stringify(added));
        id = added.id;
        assert.equal((await query("saves.get", { id })).inboxState, "review");
        const folderIds = created.map((folder) => folder.id).sort(byCodeUnit);
        const filed = await query("folders.fileFromInbox", {
          saveIds: [id],
          folderIds,
        });
        assert.equal(filed.ok, true, JSON.stringify(filed));
        assert.deepEqual(await folderIdsOf(query, id), folderIds);
        assert.equal(
          (await query("saves.get", { id })).inboxState,
          "processed",
        );
        // One Undo step takes the Save back to review, out of both Folders.
        assert.match(filed.undoId ?? "", /\S/);
        const undone = await run(
          `window.pond.undoStep(${JSON.stringify(filed.undoId)})`,
        );
        assert.equal(undone.outcome, "done");
        assert.deepEqual(await folderIdsOf(query, id), []);
        assert.equal((await query("saves.get", { id })).inboxState, "review");
        return { filedIntoBoth: true, processed: true, undone: true };
      } finally {
        await purge(query, [id]);
        for (const folder of created)
          await query("folders.delete", { id: folder.id });
      }
    },
  },
  {
    id: "storage.web-cache-and-switch-cancel",
    queries: ["storage.webCache", "library.switchCancel"],
    async verify({ query }) {
      const cache = await query("storage.webCache");
      assert.ok(Number.isInteger(cache.bytes) && cache.bytes >= 0);
      // With no switch waiting on iCloud Drive, cancelling keeps the open Library.
      const before = await query("library.info");
      assert.deepEqual(await query("library.switchCancel"), { ok: true });
      assert.equal((await query("library.info")).path, before.path);
      return { webCacheMeasured: true, cancelKeepsLibrary: true };
    },
  },
];
