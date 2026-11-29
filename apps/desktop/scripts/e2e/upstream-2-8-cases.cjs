const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const nodePath = require("node:path");
const JSZip = require("jszip");
const {
  borrowClipboard,
  deviceImage,
  pngBytes,
  purge,
} = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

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

async function importImage(controls, name, seed, extra = {}) {
  const path = await deviceImage(
    controls,
    name,
    await pngBytes(controls.run, seed),
  );
  const imported = await controls.query("saves.importFiles", {
    paths: [path],
    ...extra,
  });
  assert.equal(imported.ok, true, JSON.stringify(imported));
  return imported.ids;
}

async function tagsOf(query, id) {
  const row = (await query("saves.list", { limit: 10_000 })).find(
    (save) => save.id === id,
  );
  return row?.tags ?? [];
}

/** Pond 2.8.3.1 additions (upstream `main` after the v2.8.3 tag). */
exports.upstream28Cases = [
  {
    id: "rules.lifecycle-and-apply-to-existing",
    queries: [
      "saves.importFiles",
      "saves.list",
      "saves.bulkEdit",
      "tags.delete",
      "rules.create",
      "rules.list",
      "rules.update",
      "rules.setEnabled",
      "rules.duplicate",
      "rules.test",
      "rules.preview",
      "rules.searchSaves",
      "rules.applyToExisting",
      "rules.applyState",
      "rules.activity",
      "rules.cancelApply",
      "rules.delete",
    ],
    async verify(controls) {
      const { query, nonce } = controls;
      const mark = `e2e-rule-${nonce}`.toLowerCase();
      const applied = `e2e-ruled-${nonce}`.toLowerCase();
      const ids = [];
      const rules = [];
      try {
        ids.push(
          ...(await importImage(
            controls,
            `rule-a-${nonce}.png`,
            `ra-${nonce}`,
            {
              tags: [mark],
            },
          )),
          ...(await importImage(
            controls,
            `rule-b-${nonce}.png`,
            `rb-${nonce}`,
            {
              tags: [mark],
            },
          )),
        );
        const input = {
          name: `E2E Rule ${nonce}`,
          enabled: true,
          trigger: { kind: "newSave", channels: ["imports"], ownerId: null },
          conditions: {
            combinator: "and",
            rules: [{ field: "tags", operator: "some", value: [mark] }],
          },
          actions: [{ kind: "addTags", tags: [applied] }],
        };
        const created = await query("rules.create", { rule: input });
        assert.equal(created.ok, true, JSON.stringify(created));
        const { id } = created.rule;
        rules.push(id);

        // Test and Preview answer what the Rule would do without changing anything.
        const tested = await query("rules.test", {
          rule: input,
          saveId: ids[0],
        });
        assert.equal(tested.matched, true);
        assert.ok(
          tested.changes.some(
            (change) => change.kind === "tag" && change.tag === applied,
          ),
        );
        const preview = await query("rules.preview", { rule: input });
        assert.equal(preview.matched, 2);
        assert.equal(preview.wouldChange, 2);
        assert.ok(!(await tagsOf(query, ids[0])).includes(applied));
        const picks = await query("rules.searchSaves", {
          text: `rule-a-${nonce}`,
        });
        assert.ok(picks.some((pick) => pick.id === ids[0]));

        const renamed = await query("rules.update", {
          id,
          rule: { ...input, name: `E2E Rule renamed ${nonce}` },
        });
        assert.equal(renamed.rule.name, `E2E Rule renamed ${nonce}`);
        assert.equal(
          (await query("rules.setEnabled", { id, enabled: false })).rule
            .enabled,
          false,
        );
        assert.equal(
          (await query("rules.list")).rules.find(
            (summary) => summary.rule.id === id,
          ).rule.enabled,
          false,
        );
        await query("rules.setEnabled", { id, enabled: true });
        const copy = await query("rules.duplicate", { id });
        assert.equal(copy.ok, true);
        assert.notEqual(copy.rule.id, id);
        rules.push(copy.rule.id);
        assert.equal(
          (await query("rules.delete", { id: copy.rule.id })).ok,
          true,
        );
        rules.pop();

        // Apply to Existing Saves runs as a job; both matching Saves gain the tag.
        assert.equal((await query("rules.applyToExisting", { id })).ok, true);
        const finished = await eventually(
          () => query("rules.applyState"),
          (state) =>
            state.status === "finished" && state.ruleId === id ? state : null,
          "rule apply job",
        );
        assert.equal(finished.error, null);
        assert.equal(finished.changed, 2);
        // The apply is one Undo step.
        assert.ok(finished.undoId);
        for (const save of ids)
          assert.ok((await tagsOf(query, save)).includes(applied));
        const runs = await query("rules.activity", { id });
        assert.equal(
          runs.filter(
            (run) => run.trigger === "apply" && run.outcome === "changed",
          ).length,
          2,
        );
        assert.deepEqual(await query("rules.cancelApply"), { ok: true });
        return {
          tested: true,
          previewed: 2,
          applied: 2,
          activityRecorded: true,
          renamedDisabledDuplicated: true,
        };
      } finally {
        for (const id of rules) await query("rules.delete", { id });
        await purge(query, ids);
        await query("tags.delete", { name: mark });
        await query("tags.delete", { name: applied });
      }
    },
  },
  {
    id: "folders.templates-save-apply-duplicate",
    queries: [
      "folders.create",
      "folders.list",
      "folders.delete",
      "folders.templates.saveFrom",
      "folders.templates.list",
      "folders.templates.duplicate",
      "folders.templates.apply",
      "folders.templates.delete",
    ],
    async verify({ query, nonce }) {
      const folders = [];
      const templates = [];
      try {
        const parent = await query("folders.create", {
          name: `E2E Template Source ${nonce}`,
        });
        folders.push(parent.id);
        const child = await query("folders.create", {
          name: `E2E Template Child ${nonce}`,
          parentId: parent.id,
        });
        const saved = await query("folders.templates.saveFrom", {
          folderId: parent.id,
          includeSubfolders: true,
          name: `E2E Template ${nonce}`,
        });
        templates.push(saved.id);
        assert.equal(saved.nodes.length, 2);
        const listed = await query("folders.templates.list");
        assert.ok(listed.builtIn.length > 0);
        assert.ok(listed.custom.some((template) => template.id === saved.id));
        const copy = await query("folders.templates.duplicate", {
          templateId: saved.id,
        });
        templates.push(copy.id);
        assert.notEqual(copy.id, saved.id);
        const result = await query("folders.templates.apply", {
          templateId: saved.id,
          parentId: null,
          name: `E2E Template Applied ${nonce}`,
        });
        folders.push(result.rootId);
        assert.equal(result.count, 2);
        const all = await query("folders.list");
        const root = all.find((folder) => folder.id === result.rootId);
        assert.equal(root.name, `E2E Template Applied ${nonce}`);
        // The template gives every folder a fresh ID, so it never shares the source's folders.
        const copied = all.find(
          (folder) =>
            folder.parentId === result.rootId && folder.name === child.name,
        );
        assert.ok(copied);
        assert.notEqual(copied.id, child.id);
        return { saved: 2, applied: 2, duplicated: true };
      } finally {
        for (const templateId of templates)
          await query("folders.templates.delete", { templateId });
        for (const id of folders) await query("folders.delete", { id });
      }
    },
  },
  {
    id: "notifications.post-read-snooze-resolve",
    queries: [
      "notifications.post",
      "notifications.list",
      "notifications.markRead",
      "notifications.snooze",
      "notifications.resolve",
      "notifications.delete",
    ],
    async verify({ query, nonce }) {
      const id = `e2e-${nonce}`;
      const other = `e2e-other-${nonce}`;
      const find = async (key) =>
        (await query("notifications.list")).find((item) => item.id === key);
      await query("notifications.post", {
        id,
        kind: "attention",
        priority: false,
        title: `E2E notification ${nonce}`,
      });
      assert.equal((await find(id))?.readAt, undefined);
      await query("notifications.markRead", { ids: [id], read: true });
      assert.ok((await find(id)).readAt > 0);
      const until = Date.now() + 3_600_000;
      await query("notifications.snooze", { ids: [id], until });
      assert.equal((await find(id)).snoozedUntil, until);
      await query("notifications.snooze", { ids: [id], until: null });
      assert.equal((await find(id)).snoozedUntil, undefined);
      await query("notifications.resolve", { ids: [id] });
      assert.equal(await find(id), undefined);
      await query("notifications.post", {
        id: other,
        kind: "activity",
        priority: false,
        title: `E2E activity ${nonce}`,
      });
      await query("notifications.delete", { ids: [other] });
      assert.equal(await find(other), undefined);
      return { read: true, snoozed: true, resolved: true, deleted: true };
    },
  },
  {
    id: "fish.sections-and-arrange",
    queries: ["fish.list", "fish.sections", "fish.setSections", "fish.arrange"],
    async verify({ query, nonce }) {
      const sections = await query("fish.sections");
      const fishes = await query("fish.list");
      assert.ok(fishes.length > 0);
      const original = fishes.map((fish) => ({
        id: fish.id,
        pinned: fish.pinned ?? false,
        section: fish.section ?? null,
      }));
      const section = { id: `e2e-${nonce}`.toLowerCase(), name: "E2E Section" };
      try {
        const next = await query("fish.setSections", {
          sections: [...sections, section],
        });
        assert.ok(next.some((entry) => entry.id === section.id));
        const [first, ...rest] = original;
        assert.deepEqual(
          await query("fish.arrange", {
            placements: [
              ...rest,
              { ...first, pinned: false, section: section.id },
            ],
          }),
          { ok: true },
        );
        const moved = (await query("fish.list")).find(
          (fish) => fish.id === first.id,
        );
        assert.equal(moved.section, section.id);
        return { sectionAdded: true, fishMoved: true };
      } finally {
        await query("fish.arrange", { placements: original });
        await query("fish.setSections", { sections });
      }
    },
  },
  {
    id: "duplicates.index-dismiss-restore-group-storage",
    queries: [
      "saves.importFiles",
      "saves.findDuplicates",
      "saves.duplicateIndexStatus",
      "saves.dismissDuplicates",
      "saves.rebuildDuplicateIndex",
      "saves.group",
      "saves.get",
      "saves.bulkEdit",
      "storage.duplicates",
      "storage.largestSaves",
      "storage.largestFiles",
      "storage.attribution",
    ],
    async verify(controls) {
      const { query, run, nonce } = controls;
      const ids = [];
      try {
        // Two imports of the same bytes, kept both, are an exact duplicate pair.
        const bytes = await pngBytes(run, `dup-${nonce}`);
        const [first] = await importImage(
          controls,
          `dup-a-${nonce}.png`,
          `dup-${nonce}`,
        );
        ids.push(first);
        const again = await deviceImage(controls, `dup-b-${nonce}.png`, bytes);
        const kept = await query("saves.importFiles", {
          paths: [again],
          duplicateDecisions: { [again]: "keep-both" },
        });
        const [second] = kept.ids;
        ids.push(second);
        assert.notEqual(second, first);
        const pair = await eventually(
          () => query("saves.findDuplicates", { ids: [first, second] }),
          (scan) =>
            scan.pairs.find(
              (entry) =>
                entry.ids.includes(first) && entry.ids.includes(second),
            ),
          "exact duplicate pair",
        );
        assert.equal(pair.relation, "exact");
        const storage = await query("storage.duplicates");
        assert.ok(storage.groups >= 1);
        assert.ok(storage.ids.includes(first) || storage.ids.includes(second));
        assert.equal(
          (
            await query("saves.dismissDuplicates", {
              pairs: [{ ids: pair.ids, relation: pair.relation }],
            })
          ).dismissed,
          1,
        );
        const after = await query("saves.findDuplicates", {
          ids: [first, second],
        });
        assert.ok(
          !after.pairs.some(
            (entry) => entry.ids.includes(first) && entry.ids.includes(second),
          ),
        );
        const rebuilt = await query("saves.rebuildDuplicateIndex");
        assert.equal(rebuilt.ok, true);
        assert.ok(rebuilt.assets >= 2);
        // The status counts distinct file contents, so both identical copies are one asset.
        const status = await query("saves.duplicateIndexStatus");
        assert.ok(status.assets >= 1);
        assert.ok(
          status.fingerprinted + status.pending + status.failed <=
            status.assets,
        );

        // A re-import can bring a trashed match back with an explicit "restore".
        const restoreBytes = await pngBytes(run, `restore-${nonce}`);
        const [trashed] = await importImage(
          controls,
          `restore-${nonce}.png`,
          `restore-${nonce}`,
        );
        ids.push(trashed);
        await query("saves.bulkEdit", {
          ids: [trashed],
          operation: { kind: "trash" },
        });
        assert.ok((await query("saves.get", { id: trashed })).deletedAt);
        const back = await deviceImage(
          controls,
          `restore-again-${nonce}.png`,
          restoreBytes,
        );
        const restored = await query("saves.importFiles", {
          paths: [back],
          duplicateDecisions: { [back]: "restore" },
        });
        assert.deepEqual(restored.ids, [trashed]);
        assert.equal(
          (await query("saves.get", { id: trashed })).deletedAt,
          null,
        );

        // Grouping copies both images into one gallery and trashes the members.
        const grouped = await query("saves.group", { ids: [first, trashed] });
        assert.equal(grouped.ok, true, JSON.stringify(grouped));
        assert.equal(grouped.grouped, 2);
        ids.push(grouped.id);
        assert.equal(
          (await query("saves.get", { id: grouped.id })).deletedAt,
          null,
        );
        for (const member of [first, trashed])
          assert.ok((await query("saves.get", { id: member })).deletedAt);

        const largest = await query("storage.largestSaves", { limit: 5 });
        assert.ok(largest.saves.length > 0 && largest.saves[0].fileSize > 0);
        const files = await query("storage.largestFiles", { limit: 5 });
        assert.ok(files.files.length > 0);
        const attribution = await query("storage.attribution");
        assert.ok(attribution.totalBytes > 0 && attribution.saves > 0);
        return {
          exactPair: true,
          dismissed: 1,
          restoredFromTrash: true,
          grouped: 2,
          storageInsights: true,
        };
      } finally {
        await purge(query, ids);
      }
    },
  },
  {
    id: "clipboard.stage-review-import-and-copy-prompt",
    queries: [
      "saves.stageClipboard",
      "saves.discardStagedClipboard",
      "saves.importFiles",
      "saves.copyPrompt",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, run, click, nonce } = controls;
      const clipboard = await borrowClipboard();
      const ids = [];
      try {
        // The browser reads its own clipboard only while the page has focus.
        await click("[data-library-search]");
        await clipboard.writePng(await pngBytes(run, `stage-${nonce}`));
        const staged = await query("saves.stageClipboard");
        assert.equal(staged.ok, true, JSON.stringify(staged));
        assert.equal(staged.paths.length, 1);
        const imported = await query("saves.importFiles", {
          paths: staged.paths,
          origin: "clipboard",
        });
        assert.equal(imported.ok, true, JSON.stringify(imported));
        ids.push(...imported.ids);
        const discard = await query("saves.stageClipboard");
        assert.deepEqual(
          await query("saves.discardStagedClipboard", { paths: discard.paths }),
          { ok: true },
        );
        assert.deepEqual(await query("saves.copyPrompt", { ids }), {
          ok: true,
        });
        // The browser writes its own clipboard; the system clipboard catches up a moment later.
        const prompt = await eventually(
          () => clipboard.readText(),
          (text) => (text.includes(ids[0]) ? text : null),
          "copied prompt on the clipboard",
          5000,
        );
        assert.ok(prompt.includes("Pond:"), prompt);
        return { staged: 1, imported: 1, discarded: true, promptCopied: true };
      } finally {
        await clipboard.restore();
        await purge(query, ids);
      }
    },
  },
  {
    id: "share.page-export-and-links-without-host",
    queries: [
      "saves.importFiles",
      "saves.exportSharePage",
      "shareHost.get",
      "shareLinks.list",
      "shareLinks.publish",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, mode, native, nonce } = controls;
      const ids = [];
      try {
        ids.push(
          ...(await importImage(
            controls,
            `share-${nonce}.png`,
            `share-${nonce}`,
          )),
        );
        const exported = await query("saves.exportSharePage", { ids });
        assert.equal(exported.ok, true, JSON.stringify(exported));
        assert.equal(exported.exported, 1);
        let pageHasIndex;
        if (mode === "web") {
          // The browser receives the page as one zip download.
          assert.equal(exported.filename, "Share Page.zip");
          const path = await eventually(
            () => [...native.completed],
            (done) =>
              done.find((file) => nodePath.basename(file) === "Share Page.zip"),
            "Share Page download",
          );
          const zip = await JSZip.loadAsync(readFileSync(path));
          pageHasIndex = Object.keys(zip.files).some((name) =>
            name.endsWith("index.html"),
          );
        } else {
          assert.ok(exported.path.startsWith(native.exportFolder));
          pageHasIndex = existsSync(nodePath.join(exported.path, "index.html"));
        }
        assert.equal(pageHasIndex, true);
        // Without a Share Host, publishing asks for one instead of failing silently.
        assert.deepEqual(await query("shareHost.get"), { host: null });
        assert.deepEqual(await query("shareLinks.list"), []);
        assert.deepEqual(await query("shareLinks.publish", { ids }), {
          ok: false,
          reason: "no_host",
        });
        return { exported: 1, pageHasIndex, publishWithoutHost: "no_host" };
      } finally {
        await purge(query, ids);
      }
    },
  },
  {
    id: "ui.pond-2-8-3-1-tour",
    queries: [
      "folders.create",
      "folders.delete",
      "saves.importFiles",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, run, waitFor, snapshot, mode, nonce } = controls;
      const { navigate } = createNavigation(controls);
      const folder = await query("folders.create", {
        name: `E2E Route ${nonce}`,
      });
      const ids = [];
      try {
        ids.push(
          ...(await importImage(
            controls,
            `route-${nonce}.png`,
            `route-${nonce}`,
            {
              folderIds: [folder.id],
            },
          )),
        );
        // Every Library view has its own route, so a reload stays on the folder.
        await navigate(
          `/folders/${folder.id}`,
          `document.querySelector('[data-save-id="${ids[0]}"]')`,
        );
        if (mode === "web")
          assert.equal(await run("location.pathname"), `/folders/${folder.id}`);
        await snapshot(`${mode}-folder-route`);
        // Older Circé browser links kept the folder in "?folder="; they move to its route.
        if (mode === "web") {
          await navigate(
            `/?folder=${folder.id}`,
            `document.querySelector('[data-save-id="${ids[0]}"]')`,
          );
          assert.equal(await run("location.pathname"), `/folders/${folder.id}`);
          assert.equal(await run("location.search"), "");
        }
        await navigate(
          "/settings/rules",
          "document.body.innerText.includes('New Rule')",
        );
        await snapshot(`${mode}-settings-rules`);
        await navigate(
          "/settings/storage",
          "document.body.innerText.includes('Storage')",
        );
        await snapshot(`${mode}-settings-storage`);
        // A visiting browser shares Source sessions through the Circé extension, not Pond's store build.
        await navigate(
          "/sources",
          "document.body.innerText.includes('New Source')",
        );
        const extensionOffered = await run(
          "Array.from(document.querySelectorAll('button')).some((button) => button.textContent.trim() === 'Get Extension')",
        );
        assert.equal(extensionOffered, mode !== "web");
        if (mode === "web")
          await waitFor(
            "document.body.innerText.includes('Sign in through the Circé browser extension')",
          );
        await snapshot(`${mode}-sources-intro`);
        await navigate("/", "document.querySelector('[data-library-search]')");
        return { folderRoute: true, legacyRedirect: true, sourcesIntro: true };
      } finally {
        await purge(query, ids);
        await query("folders.delete", { id: folder.id });
      }
    },
  },
];
