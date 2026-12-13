const assert = require("node:assert/strict");
const { existsSync, readFileSync, rmSync } = require("node:fs");
const nodePath = require("node:path");
const JSZip = require("jszip");
const {
  byCodeUnit,
  eventually,
  folderIdsOf,
  importImage,
  purge,
} = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");
const {
  importZoteroFromMenu,
  zoteroDataDirectory,
} = require("./upstream-2-8-4-cases.cjs");

const DAY_MS = 24 * 60 * 60 * 1000;
const LIBRARY_READY =
  "document.querySelector('[data-library-search]') && document.querySelector('[aria-label=\"Search Circé\"]')";

/** Reads a Share Page's index.html from the browser's zip download or the desktop's export folder. */
async function sharePageHtml({ mode, native }, exported) {
  if (mode !== "web")
    return readFileSync(nodePath.join(exported.path, "index.html"), "utf8");
  const path = await eventually(
    () => [...native.completed],
    (done) =>
      done.find((file) => nodePath.basename(file) === exported.filename),
    "Share Page download",
  );
  const zip = await JSZip.loadAsync(readFileSync(path));
  const index = Object.keys(zip.files).find((name) =>
    name.endsWith("index.html"),
  );
  assert.ok(index, Object.keys(zip.files).join(", "));
  return zip.file(index).async("string");
}

/** Pond 2.8.6.1 additions (upstream v2.8.6 and `main` after it). */
exports.upstream286Cases = [
  {
    id: "rediscover.older-save-from-command-menu",
    queries: [
      "saves.pickZoteroLibrary",
      "saves.importZotero",
      "saves.rediscover",
      "saves.list",
      "folders.list",
      "folders.delete",
    ],
    async verify(controls) {
      const { query, run, waitFor, type, press, nonce, mode } = controls;
      const { navigate, clickText } = createNavigation(controls);
      await navigate("/", LIBRARY_READY);
      // Zotero keeps an item's date added, so this Save is old enough to come back.
      const directory = zoteroDataDirectory(nonce);
      const title = `E2E Zotero paper ${nonce}`;
      const shownKey = await run(
        "'pond:rediscovered:' + window.pond.libraryId()",
      );
      const shownBefore = await run(
        `localStorage.getItem(${JSON.stringify(shownKey)})`,
      );
      let id = null;
      try {
        await importZoteroFromMenu(
          controls,
          directory,
          "Imported 1 Save from Zotero",
        );
        controls.exercised("saves.pickZoteroLibrary", "saves.importZotero");
        const cutoff = Date.now() - 30 * DAY_MS;
        const rows = await query("saves.list", { limit: 10_000 });
        const fixture = rows.find((save) => save.title === title);
        assert.ok(fixture, "The Zotero item became a Save.");
        id = fixture.id;
        assert.ok(fixture.savedAt <= cutoff, String(fixture.savedAt));
        // Other older Saves count as already shown, so the pick is this Save on any Library.
        const others = rows
          .filter(
            (save) =>
              save.id !== id &&
              save.savedAt <= cutoff &&
              !save.deletedAt &&
              save.inboxState !== "review" &&
              save.inboxState !== "snoozed",
          )
          .map((save) => save.id);
        assert.ok(others.length < 500, "Fits the remembered list.");
        assert.deepEqual(
          await query("saves.rediscover", { recentIds: others }),
          { id },
        );
        await run(
          `localStorage.setItem(${JSON.stringify(shownKey)}, ${JSON.stringify(JSON.stringify(others))})`,
        );

        await controls.click('[aria-label="Search Circé"]');
        await waitFor(
          "document.querySelector('[role=dialog][aria-label=\"Search Circé\"]') && document.activeElement?.tagName === 'INPUT'",
        );
        await type("Rediscover");
        await clickText('[role="option"]', "Rediscover");
        await waitFor(
          `(() => { const dialog = document.querySelector('[aria-label="Rediscover"]'); return Boolean(dialog && dialog.textContent.includes(${JSON.stringify(title)})); })()`,
        );
        // The overlay remembers what it showed on this computer.
        assert.equal(
          JSON.parse(
            await run(`localStorage.getItem(${JSON.stringify(shownKey)})`),
          ).at(-1),
          id,
        );
        await controls.snapshot(`${mode}-rediscover`);

        // Once every older Save has been shown, Show Another goes back to the one shown longest ago.
        await clickText('[aria-label="Rediscover"] button', "Show Another");
        if (others.length === 0)
          await waitFor(
            "document.body.innerText.includes('No other older Saves yet')",
          );
        else
          await waitFor(
            `(() => { const dialog = document.querySelector('[aria-label="Rediscover"]'); return Boolean(dialog && !dialog.textContent.includes(${JSON.stringify(title)})); })()`,
          );
        await press("Escape");
        await waitFor("!document.querySelector('[aria-label=\"Rediscover\"]')");
        return {
          openedFromCommandMenu: true,
          showsOlderSave: true,
          remembersShown: true,
          showAnother: others.length === 0 ? "no_other" : "oldest_shown",
        };
      } finally {
        await run(
          shownBefore === null
            ? `localStorage.removeItem(${JSON.stringify(shownKey)})`
            : `localStorage.setItem(${JSON.stringify(shownKey)}, ${JSON.stringify(shownBefore)})`,
        );
        await purge(query, [id]);
        for (const folder of await query("folders.list"))
          if (folder.name === `E2E Zotero ${nonce}` && !folder.parentId)
            await query("folders.delete", { id: folder.id });
        rmSync(nodePath.dirname(directory), { recursive: true, force: true });
      }
    },
  },
  {
    id: "smart-folder.share-page-takes-its-name",
    queries: [
      "savedViews.create",
      "savedViews.delete",
      "saves.importFiles",
      "saves.exportSharePage",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, nonce } = controls;
      const name = `E2E Smart Share ${nonce}`;
      const ids = [];
      let viewId = null;
      try {
        ids.push(
          ...(await importImage(
            controls,
            `smart-share-${nonce}.png`,
            `smart-share-${nonce}`,
          )),
        );
        const view = await query("savedViews.create", {
          name,
          kind: "smart_folder",
          query: {
            combinator: "and",
            rules: [{ field: "rating", operator: "gte", value: 3 }],
          },
        });
        assert.equal(view.ok, true, JSON.stringify(view));
        viewId = view.id;
        // Every browser export downloads to the same "Share Page.zip", so forget earlier ones.
        for (const file of controls.native.completed)
          if (nodePath.basename(file) === "Share Page.zip")
            controls.native.completed.delete(file);
        const exported = await query("saves.exportSharePage", {
          ids,
          savedViewId: viewId,
        });
        assert.equal(exported.ok, true, JSON.stringify(exported));
        assert.equal(exported.exported, 1);
        if (controls.mode === "web")
          assert.equal(exported.filename, "Share Page.zip");
        else assert.ok(existsSync(exported.path), exported.path);
        // The page takes the Smart Folder's name, as a Folder's page takes the Folder's.
        const html = await sharePageHtml(controls, exported);
        assert.ok(
          html.includes(name),
          "The Share Page names the Smart Folder.",
        );
        return { exported: 1, namedAfterSmartFolder: true };
      } finally {
        if (viewId) await query("savedViews.delete", { id: viewId });
        await purge(query, ids);
      }
    },
  },
  {
    id: "inspector.select-multiple-folders",
    queries: [
      "folders.create",
      "folders.assign",
      "folders.memberships",
      "folders.delete",
      "saves.importFiles",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, waitFor, click, nonce, mode } = controls;
      const { navigate, clickText } = createNavigation(controls);
      const names = [`E2E Pick A ${nonce}`, `E2E Pick B ${nonce}`];
      const created = [];
      const ids = [];
      try {
        for (const folderName of names)
          created.push(await query("folders.create", { name: folderName }));
        ids.push(
          ...(await importImage(
            controls,
            `inspector-${nonce}.png`,
            `inspector-${nonce}`,
          )),
        );
        await navigate(
          `/?save=${encodeURIComponent(ids[0])}`,
          "document.querySelector('[aria-label=\"Add Folder\"]')",
        );
        await click('[aria-label="Add Folder"]');
        await clickText('[role="menuitem"]', "Select Multiple");
        const dialog = '[aria-label="Add to Multiple Folders"]';
        await waitFor(`document.querySelector(${JSON.stringify(dialog)})`);
        // Staging both Folders assigns nothing until the batch is applied.
        for (const folderName of names)
          await click(`${dialog} [aria-label=${JSON.stringify(folderName)}]`);
        assert.deepEqual(await folderIdsOf(query, ids[0]), []);
        await clickText(`${dialog} button`, "Add to 2 Folders");
        await waitFor(`!document.querySelector(${JSON.stringify(dialog)})`);
        const expected = created.map((folder) => folder.id).sort(byCodeUnit);
        await eventually(
          () => folderIdsOf(query, ids[0]),
          (current) => current.length === 2,
          "Both Folders assigned",
        );
        assert.deepEqual(await folderIdsOf(query, ids[0]), expected);
        controls.exercised("folders.assign");
        await controls.snapshot(`${mode}-inspector-multiple-folders`);
        await navigate("/", LIBRARY_READY);
        return { staged: 2, assignedTogether: true };
      } finally {
        await purge(query, ids);
        for (const folder of created)
          await query("folders.delete", { id: folder.id });
      }
    },
  },
];
