const assert = require("node:assert/strict");
const { byCodeUnit, deviceImage, pngBytes, purge } = require("./fixtures.cjs");

/** Polls a host query until `accept` returns a value, for work that settles after the call returns. */
async function eventually(read, accept, label, timeout = 30_000) {
  const start = Date.now();
  for (;;) {
    const value = accept(await read());
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`Timed out: ${label}`);
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
  }
}

async function manualSave(query, title) {
  const created = await query("saves.createManual", {
    title,
    note: `${title} note`,
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  return created.id;
}

/** A Canvas snapshot as text, to find the Saves placed on it. */
const placed = (snapshot) => JSON.stringify(snapshot.content ?? snapshot);

/** Scenarios for host queries the coverage backlog listed as pending, checked on both surfaces. */
exports.backlogCases = [
  {
    id: "folders.batch-create-move-rename-color",
    queries: [
      "folders.create",
      "folders.createBatch",
      "folders.createWithSaves",
      "folders.summaries",
      "folders.setSaveFolders",
      "folders.renameBatch",
      "folders.moveBatch",
      "folders.setColor",
      "folders.downloading",
      "folders.list",
      "folders.memberships",
      "folders.delete",
      "saves.createManual",
    ],
    async verify({ query, nonce }) {
      const ids = [];
      const roots = [];
      try {
        const parent = await query("folders.create", {
          name: `E2E Batch parent ${nonce}`,
        });
        roots.push(parent.id);
        const batch = await query("folders.createBatch", {
          names: [`E2E Batch a ${nonce}`, `E2E Batch b ${nonce}`],
          parentId: parent.id,
        });
        assert.equal(batch.length, 2, JSON.stringify(batch));
        const [a, b] = batch;
        assert.ok(batch.every((folder) => folder.parentId === parent.id));

        ids.push(
          await manualSave(query, `E2E Batch one ${nonce}`),
          await manualSave(query, `E2E Batch two ${nonce}`),
        );
        const withSaves = await query("folders.createWithSaves", {
          name: `E2E Batch c ${nonce}`,
          parentId: parent.id,
          saveIds: [ids[0]],
        });
        assert.equal(withSaves.parentId, parent.id);
        const summaries = await query("folders.summaries", {
          parentId: parent.id,
        });
        assert.equal(summaries.length, 3, JSON.stringify(summaries));
        assert.equal(
          summaries.find((row) => row.id === withSaves.id).directSaveCount,
          1,
        );

        // One Save filed into two Folders replaces its Folders in one step.
        const filed = await query("folders.setSaveFolders", {
          saveId: ids[1],
          folderIds: [a.id, b.id],
        });
        assert.equal(filed.ok, true, JSON.stringify(filed));
        const memberships = (await query("folders.memberships"))
          .filter((row) => row.saveId === ids[1])
          .map((row) => row.folderId)
          .sort(byCodeUnit);
        assert.deepEqual(memberships, [a.id, b.id].sort(byCodeUnit));

        const renamed = await query("folders.renameBatch", {
          ids: [a.id, b.id],
          pattern: `E2E Renamed {n} ${nonce}`,
          start: 1,
        });
        assert.deepEqual(renamed, { ok: true, renamed: 2 });
        const byId = async (id) =>
          (await query("folders.list")).find((folder) => folder.id === id);
        assert.match((await byId(a.id)).name, /^E2E Renamed \d+ /);
        assert.notEqual((await byId(a.id)).name, (await byId(b.id)).name);

        const moved = await query("folders.moveBatch", {
          ids: [b.id],
          parentId: null,
        });
        assert.equal(moved.ok, true, JSON.stringify(moved));
        roots.push(b.id);
        assert.equal((await byId(b.id)).parentId, null);

        assert.deepEqual(
          await query("folders.setColor", { id: a.id, color: "#cc3026" }),
          { ok: true },
        );
        assert.equal((await byId(a.id)).color, "#cc3026");
        assert.deepEqual(
          await query("folders.downloading", { folderIds: [a.id] }),
          { count: 0 },
        );
        return {
          batchCreated: true,
          createdWithSaves: true,
          renamed: true,
          moved: true,
          colored: true,
        };
      } finally {
        await purge(query, ids);
        for (const id of roots) await query("folders.delete", { id });
      }
    },
  },
  {
    id: "tags.convert-merge-groups-and-rename-views",
    queries: [
      "tags.create",
      "tags.list",
      "tags.convertToGroup",
      "tags.delete",
      "tagGroups.create",
      "tagGroups.addTags",
      "tagGroups.merge",
      "tagGroups.list",
      "tagGroups.delete",
      "savedViews.create",
      "savedViews.renameBatch",
      "savedViews.list",
      "savedViews.delete",
    ],
    async verify({ query, nonce }) {
      const tag = `e2e-convert-${nonce}`.toLowerCase();
      const member = `e2e-member-${nonce}`.toLowerCase();
      const target = `E2E merged group ${nonce}`;
      const views = [];
      try {
        await query("tags.create", { name: tag });
        await query("tags.create", { name: member });
        assert.deepEqual(await query("tags.convertToGroup", { name: tag }), {
          ok: true,
        });
        assert.ok(
          (await query("tagGroups.list")).some((group) => group.name === tag),
        );
        assert.ok(!(await query("tags.list")).some((row) => row.name === tag));

        await query("tagGroups.create", { name: target, color: "blue" });
        await query("tagGroups.addTags", { tags: [member], group: tag });
        const merged = await query("tagGroups.merge", {
          from: tag,
          to: target,
        });
        assert.equal(merged.ok, true, JSON.stringify(merged));
        const groups = await query("tagGroups.list");
        assert.ok(!groups.some((group) => group.name === tag));
        assert.deepEqual(
          groups.find((group) => group.name === target).tagNames,
          [member],
        );

        for (const name of ["one", "two"]) {
          const view = await query("savedViews.create", {
            name: `E2E view ${name} ${nonce}`,
            kind: "saved_view",
            query: { combinator: "and", rules: [] },
          });
          assert.equal(view.ok, true, JSON.stringify(view));
          views.push(view.id);
        }
        assert.deepEqual(
          await query("savedViews.renameBatch", {
            ids: views,
            pattern: `E2E batch view {n} ${nonce}`,
          }),
          { ok: true, renamed: 2 },
        );
        const names = (await query("savedViews.list"))
          .filter((row) => views.includes(row.id))
          .map((row) => row.name);
        assert.equal(names.length, 2);
        assert.ok(names.every((name) => name.startsWith("E2E batch view")));
        return { convertedToGroup: true, merged: true, viewsRenamed: true };
      } finally {
        for (const id of views) await query("savedViews.delete", { id });
        await query("tagGroups.delete", { name: target });
        await query("tagGroups.delete", { name: tag });
        await query("tags.delete", { name: member });
      }
    },
  },
  {
    id: "saves.trash-restore-empty-and-search",
    queries: [
      "saves.createManual",
      "saves.bulkEdit",
      "saves.restoreAll",
      "saves.emptyTrash",
      "saves.sidebarCounts",
      "saves.listPage",
      "saves.searchFts",
      "saves.query",
      "saves.rawJson",
      "saves.get",
    ],
    async verify({ query, nonce }) {
      const ids = [];
      try {
        for (const name of ["alpha", "beta", "gamma"])
          ids.push(await manualSave(query, `E2E Trash ${name} ${nonce}`));
        const search = await eventually(
          () =>
            query("saves.searchFts", {
              q: nonce,
              limit: 20,
              deletedOnly: false,
            }),
          (result) => (result.ids.length >= 3 ? result : null),
          "full-text index",
        );
        assert.deepEqual(
          [...search.ids].sort(byCodeUnit),
          [...ids].sort(byCodeUnit),
        );
        const found = await query("saves.query", {
          deletedOnly: false,
          query: {
            combinator: "and",
            rules: [
              {
                field: "title",
                operator: "startsWith",
                value: `E2E Trash alpha ${nonce}`,
              },
            ],
          },
        });
        assert.deepEqual(found.ids, [ids[0]]);
        const raw = await query("saves.rawJson", { id: ids[0] });
        assert.equal(raw.id, ids[0]);

        // Paging walks the whole Library one row at a time, without repeats, and then stops.
        const seen = new Set();
        let cursor = null;
        do {
          const result = await query("saves.listPage", { limit: 1, cursor });
          assert.equal(result.rows.length, 1);
          assert.ok(!seen.has(result.rows[0].id));
          seen.add(result.rows[0].id);
          cursor = result.nextCursor;
        } while (cursor);
        assert.equal(
          seen.size,
          (await query("saves.sidebarCounts", {})).library,
        );
        assert.ok(ids.every((id) => seen.has(id)));

        const before = await query("saves.sidebarCounts", {});
        await query("saves.bulkEdit", {
          ids: ids.slice(0, 2),
          operation: { kind: "trash" },
        });
        const trashed = await query("saves.sidebarCounts", {});
        assert.equal(trashed.trash, before.trash + 2);
        assert.equal(trashed.library, before.library - 2);
        const restored = await query("saves.restoreAll", {});
        assert.equal(restored.ok, true);
        assert.ok(restored.count >= 2, JSON.stringify(restored));
        assert.equal((await query("saves.sidebarCounts", {})).trash, 0);
        assert.equal(
          (await query("saves.get", { id: ids[0] })).deletedAt,
          null,
        );

        await query("saves.bulkEdit", {
          ids: [ids[2]],
          operation: { kind: "trash" },
        });
        const emptied = await query("saves.emptyTrash", {});
        assert.equal(emptied.ok, true);
        assert.ok(emptied.count >= 1, JSON.stringify(emptied));
        assert.equal((await query("saves.sidebarCounts", {})).trash, 0);
        const gone = await query("saves.get", { id: ids[2] }).catch(() => null);
        assert.ok(gone === null || gone === undefined, JSON.stringify(gone));
        ids.pop();
        return {
          searched: true,
          paged: true,
          restoredAll: true,
          emptiedTrash: true,
        };
      } finally {
        await purge(query, ids);
      }
    },
  },
  {
    id: "saves.rename-extension-color-and-blank-documents",
    queries: [
      "saves.importFiles",
      "saves.batchRename",
      "saves.batchEditExtension",
      "saves.reanalyzeColors",
      "saves.setPrimaryColor",
      "saves.removeCustomThumbnail",
      "saves.listBlankDocuments",
      "saves.createBlankDocument",
      "saves.get",
    ],
    async verify(controls) {
      const { query, nonce } = controls;
      const ids = [];
      try {
        const path = await deviceImage(
          controls,
          `e2e-rename-${nonce}.png`,
          await pngBytes(controls.run, `rename-${nonce}`),
        );
        const imported = await query("saves.importFiles", { paths: [path] });
        assert.equal(imported.ok, true, JSON.stringify(imported));
        const [id] = imported.ids;
        ids.push(id);

        assert.deepEqual(
          await query("saves.batchRename", {
            ids: [id],
            pattern: `E2E renamed {n} ${nonce}`,
            start: 7,
          }),
          { ok: true, renamed: 1 },
        );
        assert.match(
          (await query("saves.get", { id })).title,
          new RegExp(`^E2E renamed 0*7 ${nonce}$`),
        );

        const extension = await query("saves.batchEditExtension", {
          ids: [id],
          extension: ".PNG2",
        });
        assert.equal(extension.ok, true, JSON.stringify(extension));
        assert.equal(extension.changed, 1, JSON.stringify(extension));
        const files = (await query("saves.get", { id })).files;
        assert.ok(
          files.some((file) => file.path.endsWith(".png2")),
          JSON.stringify(files),
        );

        // The primary color must be one the Save's own image yields.
        const analyzed = await query("saves.reanalyzeColors", { id });
        assert.equal(analyzed.ok, true, JSON.stringify(analyzed));
        const colors = (await query("saves.get", { id })).dominantColors;
        assert.ok(colors.length > 0, JSON.stringify(colors));
        const color = colors.at(-1);
        assert.deepEqual(await query("saves.setPrimaryColor", { id, color }), {
          ok: true,
        });
        assert.equal(
          (await query("saves.get", { id })).primaryColor,
          color.toLowerCase(),
        );
        assert.equal(
          (await query("saves.setPrimaryColor", { id, color: "#010203" })).ok,
          false,
        );
        assert.equal(
          (await query("saves.removeCustomThumbnail", { id })).ok,
          true,
        );

        const blank = await query("saves.listBlankDocuments", {});
        assert.ok(blank.kinds.includes("word"), JSON.stringify(blank.kinds));
        const document = await query("saves.createBlankDocument", {
          kind: "word",
        });
        assert.equal(document.ok, true, JSON.stringify(document));
        ids.push(document.id);
        const created = await query("saves.get", { id: document.id });
        assert.ok(
          created.files.some((file) => file.path.endsWith(".docx")),
          JSON.stringify(created.files),
        );
        return {
          renamed: true,
          extensionChanged: true,
          primaryColor: true,
          blankDocument: true,
        };
      } finally {
        await purge(query, ids);
      }
    },
  },
  {
    id: "api.tokens-and-ingest-token",
    queries: [
      "apiTokens.create",
      "apiTokens.list",
      "apiTokens.revoke",
      "settings.ingestToken",
      "settings.rotateIngestToken",
      "api.status",
    ],
    async verify({ query, nonce }) {
      const created = await query("apiTokens.create", {
        name: `E2E token ${nonce}`,
        scopes: ["search"],
      });
      assert.match(created.token, /\S{16,}/);
      assert.deepEqual(created.info.scopes, ["search"]);
      try {
        const listed = (await query("apiTokens.list")).tokens.find(
          (token) => token.id === created.info.id,
        );
        assert.ok(listed, "The new token is listed.");
        // The list never hands the secret back.
        assert.ok(!JSON.stringify(listed).includes(created.token));
      } finally {
        assert.deepEqual(
          await query("apiTokens.revoke", { id: created.info.id }),
          { ok: true },
        );
      }
      assert.ok(
        !(await query("apiTokens.list")).tokens.some(
          (token) => token.id === created.info.id,
        ),
      );

      const before = (await query("settings.ingestToken")).token;
      const rotated = (await query("settings.rotateIngestToken")).token;
      assert.match(rotated, /\S{16,}/);
      assert.notEqual(rotated, before);
      assert.equal((await query("settings.ingestToken")).token, rotated);
      const status = await query("api.status");
      assert.ok(
        ["disabled", "stopped", "listening", "failed"].includes(status.state),
        JSON.stringify(status),
      );
      return { tokenLifecycle: true, ingestRotated: true };
    },
  },
  {
    id: "conversion.presets-and-capabilities",
    queries: [
      "conversion.capabilities",
      "conversion.presets",
      "conversion.savePreset",
      "conversion.deletePreset",
    ],
    async verify({ query, nonce }) {
      const capabilities = await query("conversion.capabilities", {});
      assert.ok(capabilities.length > 0, JSON.stringify(capabilities));
      const id = `e2e-${nonce}`;
      const saved = await query("conversion.savePreset", {
        preset: {
          id,
          name: `E2E preset ${nonce}`,
          format: "webp",
          width: 320,
          height: null,
          quality: 80,
          lossless: false,
        },
      });
      assert.equal(saved.id, id);
      try {
        const listed = (await query("conversion.presets", {})).find(
          (preset) => preset.id === id,
        );
        assert.equal(listed?.width, 320);
        assert.equal(listed?.format, "webp");
      } finally {
        assert.deepEqual(await query("conversion.deletePreset", { id }), {
          ok: true,
        });
      }
      assert.ok(
        !(await query("conversion.presets", {})).some(
          (preset) => preset.id === id,
        ),
      );
      return { capabilities: capabilities.length, presetLifecycle: true };
    },
  },
  {
    id: "status.queue-downloads-sync-and-storage",
    queries: [
      "saves.createManual",
      "queue.summary",
      "queue.generations",
      "queue.attempts",
      "downloads.activity",
      "downloads.history",
      "downloads.ingestingOrFailed",
      "pipeline.inflight",
      "sync.recent",
      "sync.runs",
      "sync.stats",
      "storage.snapshot",
      "storage.guardState",
      "library.verifyIntegrity",
      "library.rescan",
      "settings.getOnboarded",
      "autoImport.status",
      "enrichment.status",
    ],
    async verify({ query, nonce }) {
      const id = await manualSave(query, `E2E Status ${nonce}`);
      try {
        assert.ok(Number.isInteger((await query("queue.summary")).waiting));
        assert.ok(Array.isArray(await query("queue.generations")));
        assert.ok(
          Array.isArray(
            await query("queue.attempts", { saveId: id, limit: 5 }),
          ),
        );
        assert.ok(Array.isArray(await query("downloads.activity")));
        assert.ok(
          Array.isArray((await query("downloads.history", { limit: 5 })).rows),
        );
        const unfinished = await query("downloads.ingestingOrFailed");
        assert.ok(Array.isArray(unfinished));
        assert.ok(Array.isArray(await query("pipeline.inflight")));
        assert.ok(
          Array.isArray((await query("sync.recent", { limit: 5 })).runs),
        );
        assert.ok(Array.isArray((await query("sync.runs", { days: 7 })).runs));
        const stats = await query("sync.stats", { days: 7 });
        assert.ok(Number.isInteger(stats.itemsSynced));

        const snapshot = await query("storage.snapshot");
        assert.ok(snapshot.pondBytes > 0, JSON.stringify(snapshot));
        const guard = await query("storage.guardState");
        assert.ok(["ok", "warn", "exceeded"].includes(guard.state));

        const integrity = await query("library.verifyIntegrity");
        assert.equal(integrity.ok, true, JSON.stringify(integrity));
        const rescan = await query("library.rescan");
        assert.ok(rescan.total > 0, JSON.stringify(rescan));
        assert.ok(
          !rescan.missingFiles.some((row) => row.id === id),
          "A healthy Save is not missing files.",
        );

        assert.ok(
          [true, false].includes(
            (await query("settings.getOnboarded")).onboarded,
          ),
        );
        assert.ok(Array.isArray((await query("autoImport.status")).history));
        assert.ok(
          ["starting", "ready", "paused", "failed"].includes(
            (await query("enrichment.status", {})).state,
          ),
        );
        return {
          queueRead: true,
          downloadsRead: true,
          syncRead: true,
          storageRead: true,
          integrityChecked: true,
        };
      } finally {
        await purge(query, [id]);
      }
    },
  },
  {
    id: "canvas.add-saves",
    queries: [
      "canvases.create",
      "canvases.addSaves",
      "canvases.get",
      "canvases.delete",
      "saves.createManual",
    ],
    async verify({ query, nonce }) {
      const ids = [
        await manualSave(query, `E2E Canvas one ${nonce}`),
        await manualSave(query, `E2E Canvas two ${nonce}`),
      ];
      const canvas = await query("canvases.create", {
        name: `E2E Canvas ${nonce}`,
      });
      try {
        const added = await query("canvases.addSaves", {
          id: canvas.id,
          saveIds: ids,
        });
        for (const id of ids) assert.ok(placed(added).includes(id));
        const stored = await query("canvases.get", { id: canvas.id });
        for (const id of ids) assert.ok(placed(stored).includes(id));
        return { savesPlaced: ids.length };
      } finally {
        await query("canvases.delete", { id: canvas.id });
        await purge(query, ids);
      }
    },
  },
  {
    id: "fish.mcp-server-config",
    queries: [
      "fishMcp.save",
      "fishMcp.list",
      "fishMcp.setToolAccess",
      "fishMcp.remove",
    ],
    async verify({ query, nonce }) {
      const name = `e2e-${nonce.slice(0, 8)}`;
      // A disabled server is stored without Pond starting or calling it.
      const saved = await query("fishMcp.save", {
        server: {
          transport: "http",
          name,
          enabled: false,
          secretNames: [],
          toolAccess: {},
          url: "https://mcp.circe-e2e.invalid/mcp",
        },
        secrets: {},
      });
      const id = saved.id ?? saved.server?.id ?? saved.config?.id;
      assert.ok(id, JSON.stringify(saved));
      try {
        const listed = JSON.stringify(await query("fishMcp.list"));
        assert.ok(listed.includes(name), listed);
        const access = await query("fishMcp.setToolAccess", {
          id,
          tool: "search",
          access: "off",
        });
        assert.match(JSON.stringify(access), /"search":"off"/);
      } finally {
        assert.equal((await query("fishMcp.remove", { id })).ok, true);
      }
      assert.ok(!JSON.stringify(await query("fishMcp.list")).includes(name));
      return { stored: true, toolAccess: true, removed: true };
    },
  },
];
