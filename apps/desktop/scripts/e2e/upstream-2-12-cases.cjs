const assert = require("node:assert/strict");
const {
  deviceFile,
  eventually,
  importImage,
  pngBytes,
  purge,
} = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

const LIBRARY_READY = "document.querySelector('[data-library-search]')";
const PASSAGE = "Warm grain, low sun, long shadows.";
const NOTE_BODY = [
  "## Harbour edit",
  "",
  PASSAGE,
  "",
  "Pull three references before the cover crop.",
  "",
].join("\n");
const LOCK_PASSWORD = "harbour lantern 12";
/** One blank Letter page, enough for a PDF region whose picture the viewer drew. */
const BLANK_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
).toString("base64");

async function note(query, title, body = NOTE_BODY) {
  const created = await query("saves.createManual", {
    title,
    note: body,
    mediaType: "text",
  });
  assert.equal(created.ok, true, JSON.stringify(created));
  const written = await query("saves.writeNote", {
    id: created.id,
    markdown: body,
  });
  assert.equal(written.ok, true, JSON.stringify(written));
  return created.id;
}

/** Fetches a snapshot's image from the address each surface shows it from. */
function snapshotImage(run, view) {
  const name = /\.files\/([^)\s]+)\)/.exec(view.excerpt.body)?.[1];
  assert.ok(name, view.excerpt.body);
  return run(`(async () => {
    const base = document.documentElement.dataset.runtime === 'browser' ? '/web/media/' : 'pond://';
    const image = await fetch(base + '_excerpts/${view.excerpt.id}.files/${name}');
    const record = await fetch(base + '_excerpts/${view.excerpt.id}.md').then((reply) => reply.ok, () => false);
    return { ok: image.ok, type: image.headers.get('content-type'), bytes: (await image.arrayBuffer()).byteLength, record };
  })()`);
}

/** Pond 2.11.1 through 2.12.5.1 (upstream main at 432cd605a). */
exports.upstream212Cases = [
  {
    id: "excerpts.text-lifecycle",
    queries: [
      "canvases.addExcerpts",
      "excerpts.comment",
      "excerpts.createText",
      "excerpts.delete",
      "excerpts.deleteComment",
      "excerpts.editComment",
      "excerpts.extracted",
      "excerpts.get",
      "excerpts.getMany",
      "excerpts.issues",
      "excerpts.list",
      "excerpts.moveToSource",
      "excerpts.undo",
      "excerpts.updateFromSource",
      "saves.appendNote",
      "saves.extractNote",
    ],
    async verify(controls) {
      const { query, nonce, mode, snapshot } = controls;
      const { navigate } = createNavigation(controls);
      const ids = [];
      let canvas = null;
      try {
        const source = await note(query, `E2E Excerpt ${nonce}`);
        ids.push(source);
        const made = await query("excerpts.createText", {
          sourceId: source,
          markdown: PASSAGE,
          assets: [],
          hint: 0.5,
        });
        assert.equal(made.ok, true, JSON.stringify(made));
        const { id } = made.excerpt.excerpt;
        const get = () => query("excerpts.get", { id });
        assert.equal((await get()).state, "intact");
        const listed = await query("excerpts.list", { sourceId: source });
        assert.deepEqual(
          listed.map((view) => view.excerpt.id),
          [id],
        );
        assert.equal(
          (await query("excerpts.getMany", { ids: [id] })).length,
          1,
        );

        // A margin comment is searchable through its source, and can be edited and removed.
        const needle = `margin${nonce.replaceAll("-", "")}`;
        const commented = await query("excerpts.comment", {
          id,
          text: needle,
          quote: null,
        });
        assert.equal(commented.ok, true, JSON.stringify(commented));
        const [comment] = commented.excerpt.excerpt.comments;
        await eventually(
          () => query("saves.queryPage", { keywords: needle, limit: 5 }),
          (page) => page.ids.includes(source),
          "comment found by search",
        );
        await query("excerpts.editComment", {
          id,
          commentId: comment.id,
          text: "Shorter",
        });
        assert.equal((await get()).excerpt.comments[0].text, "Shorter");
        await query("excerpts.deleteComment", { id, commentId: comment.id });
        assert.equal((await get()).excerpt.comments.length, 0);

        await navigate(
          `/?save=${encodeURIComponent(source)}`,
          `document.body.innerText.includes(${JSON.stringify(PASSAGE)})`,
        );
        await controls.waitFor(
          `Array.from(document.querySelectorAll('[contenteditable="true"]')).some(node => node.getBoundingClientRect().width > 0 && node.innerText.includes(${JSON.stringify(PASSAGE)}))`,
        );
        await snapshot(`${mode}-excerpt-source`);

        // The snapshot stays as it was when the Note changes, until the person updates it.
        const changed = PASSAGE.replace("long", "longer");
        await query("saves.writeNote", {
          id: source,
          markdown: NOTE_BODY.replace(PASSAGE, changed),
        });
        const stale = await get();
        assert.equal(stale.state, "changed", JSON.stringify(stale));
        assert.ok(stale.excerpt.body.includes(PASSAGE));
        const updated = await query("excerpts.updateFromSource", { id });
        assert.equal(updated.ok, true, JSON.stringify(updated));
        assert.ok(updated.excerpt.excerpt.body.includes(changed));
        await query("excerpts.undo", { token: updated.token });
        assert.ok((await get()).excerpt.body.includes(PASSAGE));

        // An Excerpt joins a Canvas as its own item.
        canvas = await query("canvases.create", { name: `E2E ${nonce}` });
        const board = await query("canvases.addExcerpts", {
          id: canvas.id,
          excerptIds: [id],
        });
        assert.equal(board.items.length, 1);

        // Blocks moved to another Note can take their Excerpts along.
        const extracted = await query("saves.extractNote", {
          sourceId: source,
          markdown: `${PASSAGE}\n`,
          assets: [],
        });
        assert.equal(extracted.ok, true, JSON.stringify(extracted));
        ids.push(extracted.id);
        const appended = await query("saves.appendNote", {
          sourceId: source,
          targetId: extracted.id,
          markdown: "Second block.",
          assets: [],
        });
        assert.equal(appended.ok, true, JSON.stringify(appended));
        const target = await query("saves.readNote", { id: extracted.id });
        assert.ok(JSON.stringify(target).includes("Second block."));
        assert.ok(JSON.stringify(target).includes(PASSAGE));
        await query("saves.writeNote", {
          id: source,
          markdown: NOTE_BODY.replace(PASSAGE, "The light moved on."),
        });
        assert.deepEqual(
          await query("excerpts.extracted", {
            from: source,
            to: extracted.id,
          }),
          [id],
        );
        const moved = await query("excerpts.moveToSource", {
          ids: [id],
          to: extracted.id,
        });
        assert.equal(moved.ok, true, JSON.stringify(moved));
        assert.equal((await get()).excerpt.source, extracted.id);
        await query("excerpts.undo", { token: moved.token });
        assert.equal((await get()).excerpt.source, source);

        const deleted = await query("excerpts.delete", { id });
        assert.equal(await get(), null);
        await query("excerpts.undo", { token: deleted.token });
        assert.equal((await get()).excerpt.id, id);
        await query("excerpts.delete", { id });
        assert.deepEqual(await query("excerpts.issues"), []);
        return {
          commentSearch: true,
          staleThenUpdated: true,
          onCanvas: true,
          movedBetweenNotes: true,
          deleteUndone: true,
        };
      } finally {
        await navigate("/", LIBRARY_READY);
        if (canvas) await query("canvases.delete", { id: canvas.id });
        await purge(query, ids);
      }
    },
  },
  {
    id: "excerpts.region-pictures",
    queries: ["excerpts.createMedia", "excerpts.delete"],
    async verify(controls) {
      const { query, run, nonce } = controls;
      const ids = [];
      const excerpts = [];
      const rect = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
      const fileOf = async (id) => {
        const save = await query("saves.get", { id });
        return save.files.find((file) => !/thumb|poster/.test(file.kind)).path;
      };
      try {
        const [image] = await importImage(
          controls,
          `region-${nonce}.png`,
          `region-${nonce}`,
        );
        ids.push(image);
        const region = await query("excerpts.createMedia", {
          kind: "image-region",
          sourceId: image,
          asset: await fileOf(image),
          rect,
          frameIndex: 0,
        });
        assert.equal(region.ok, true, JSON.stringify(region));
        excerpts.push(region.excerpt);

        // The viewer draws a PDF region itself, so its bytes cross each transport.
        const pdf = await deviceFile(
          controls,
          `region-${nonce}.pdf`,
          BLANK_PDF,
          "application/pdf",
        );
        const imported = await query("saves.importFiles", { paths: [pdf] });
        assert.equal(imported.ok, true, JSON.stringify(imported));
        ids.push(...imported.ids);
        const input = {
          kind: "pdf-region",
          sourceId: imported.ids[0],
          asset: await fileOf(imported.ids[0]),
          page: 1,
          rect,
          text: "",
        };
        const png = await pngBytes(run, nonce);
        const page = await run(
          `window.pond.query("excerpts.createMedia", { ...${JSON.stringify(input)}, png: Uint8Array.from(atob(${JSON.stringify(png)}), (char) => char.charCodeAt(0)) })`,
        );
        assert.equal(page.ok, true, JSON.stringify(page));
        excerpts.push(page.excerpt);

        for (const view of excerpts) {
          const shown = await snapshotImage(run, view);
          assert.equal(shown.ok, true, JSON.stringify(shown));
          assert.match(shown.type, /^image\//);
          assert.ok(shown.bytes > 0);
          // Only a snapshot's images are served, never the Excerpt's own file.
          assert.equal(shown.record, false);
        }
        return { imageRegion: true, pdfRegion: true, imagesServed: true };
      } finally {
        for (const view of excerpts)
          await query("excerpts.delete", { id: view.excerpt.id });
        await purge(query, ids);
      }
    },
  },
  {
    id: "notes.lock-and-unlock",
    queries: [
      "saves.createLockPassword",
      "saves.lockNote",
      "saves.lockNotesNow",
      "saves.noteLockStatus",
      "saves.noteLockTouchId",
      "saves.removeNoteLock",
      "saves.unlockNotes",
    ],
    async verify(controls) {
      const { query, nonce, mode, snapshot } = controls;
      const { navigate } = createNavigation(controls);
      const secret = `lantern${nonce.replaceAll("-", "")}`;
      const ids = [];
      try {
        const id = await note(query, `E2E Locked ${nonce}`, `${secret}\n`);
        ids.push(id);
        const before = await query("saves.noteLockStatus");
        // Both surfaces share one Library, so the second finds the first's password and can't replace it.
        const created = await query("saves.createLockPassword", {
          password: LOCK_PASSWORD,
        });
        assert.equal(created.ok, !before.hasPassword, JSON.stringify(created));
        const opened = await query("saves.unlockNotes", {
          password: LOCK_PASSWORD,
        });
        assert.equal(opened.ok, true, JSON.stringify(opened));
        const locked = await query("saves.lockNote", { id });
        assert.equal(locked.ok, true, JSON.stringify(locked));
        await query("saves.lockNotesNow");
        assert.deepEqual(await query("saves.noteLockStatus"), {
          hasPassword: true,
          unlocked: false,
        });
        const closed = await query("saves.readNote", { id }).catch((error) => ({
          ok: false,
          error: String(error),
        }));
        assert.equal(closed.ok, false);
        assert.ok(!JSON.stringify(closed).includes(secret));
        const row = await query("saves.get", { id });
        assert.ok(!JSON.stringify(row).includes(secret), JSON.stringify(row));

        await navigate(
          `/?save=${encodeURIComponent(id)}`,
          `document.querySelector('[data-locked-note]')`,
        );
        await snapshot(`${mode}-locked-note`);

        const wrong = await query("saves.unlockNotes", {
          password: "not this one",
        });
        assert.equal(wrong.ok, false);
        const right = await query("saves.unlockNotes", {
          password: LOCK_PASSWORD,
        });
        assert.equal(right.ok, true, JSON.stringify(right));
        // The open window hears the unlock and shows the Note without a reload.
        await controls.waitFor(
          `!document.querySelector('[data-locked-note]') && document.body.innerText.includes(${JSON.stringify(secret)})`,
        );
        const removed = await query("saves.removeNoteLock", { id });
        assert.equal(removed.ok, true, JSON.stringify(removed));
        await query("saves.lockNotesNow");
        const plain = await query("saves.readNote", { id });
        assert.ok(JSON.stringify(plain).includes(secret));
        const touchId = await query("saves.noteLockTouchId");
        assert.ok(["unavailable", "off", "on"].includes(touchId));
        // Touch ID is the host's own sensor, so browsers never offer it.
        if (mode === "web") assert.equal(touchId, "unavailable");
        return {
          textHidden: true,
          wrongPasswordRefused: true,
          unlockReachedWindow: true,
          lockRemoved: true,
        };
      } finally {
        await navigate("/", LIBRARY_READY);
        await purge(query, ids);
      }
    },
  },
  {
    id: "folders.custom-order",
    queries: ["folders.arrangeSaves", "saves.queryPage"],
    async verify({ query, run, nonce }) {
      const folder = await query("folders.create", {
        name: `E2E Order ${nonce}`,
      });
      const ids = [];
      try {
        for (const name of ["A", "B", "C"])
          ids.push(await note(query, `E2E Order ${name} ${nonce}`));
        await query("folders.addSaves", {
          folderId: folder.id,
          saveIds: ids,
        });
        const [a, b, c] = ids;
        const arrange = async (saveIds, target) => {
          const result = await query("folders.arrangeSaves", {
            folderId: folder.id,
            saveIds,
            target,
          });
          assert.equal(result.ok, true, JSON.stringify(result));
        };
        const order = async () =>
          (
            await query("saves.queryPage", {
              sortKey: "manual",
              orderFolderId: folder.id,
              scope: { folderIds: [folder.id] },
              limit: 10,
            })
          ).ids;
        await arrange([c], "start");
        await arrange([a], "end");
        assert.deepEqual(await order(), [c, b, a]);
        await arrange([a], { id: c, place: "after" });
        assert.deepEqual(await order(), [c, a, b]);
        // The renderer sees the Library's order even where view settings stay on the device.
        const positions = await eventually(
          () =>
            run(
              `window.pond.query("settings.getPrefs").then((prefs) => prefs.folderViews[${JSON.stringify(folder.id)}]?.positions ?? null)`,
            ),
          (value) => (value && Object.keys(value).length >= 2 ? value : null),
          "order reached this window",
        );
        assert.ok(positions[c] < positions[a]);
        return { arranged: true, visibleToWindow: true };
      } finally {
        await query("folders.delete", { id: folder.id });
        await purge(query, ids);
      }
    },
  },
  {
    id: "watched-folders.unknown-folder-refused",
    queries: [
      "autoImport.remove",
      "autoImport.reveal",
      "autoImport.set",
      "autoImport.status",
    ],
    async verify({ query, nonce }) {
      const missing = { ok: false, reason: "missing" };
      const before = await query("autoImport.status");
      assert.deepEqual(
        await query("autoImport.set", { id: nonce, enabled: true }),
        missing,
      );
      assert.deepEqual(
        await query("autoImport.remove", { id: nonce }),
        missing,
      );
      assert.deepEqual(
        await query("autoImport.reveal", { id: nonce }),
        missing,
      );
      assert.deepEqual(await query("autoImport.status"), before);
      return { refused: true };
    },
  },
  {
    id: "saves.related-transcript-and-embedding-input",
    queries: [
      "saves.embeddingInput",
      "saves.queryRelated",
      "saves.resumeIngest",
      "saves.transcript",
    ],
    async verify({ query, nonce }) {
      const id = await note(query, `E2E Related ${nonce}`);
      try {
        const related = await query("saves.queryRelated", {
          keywords: "harbour",
        });
        assert.ok(Array.isArray(related.ids));
        assert.equal(related.ready === true || related.ready === false, true);
        assert.deepEqual(await query("saves.transcript", { id }), {
          transcript: null,
        });
        const input = await query("saves.embeddingInput", { id });
        assert.ok(JSON.stringify(input).includes(nonce), JSON.stringify(input));
        const resumed = await query("saves.resumeIngest", { ids: [id] });
        assert.deepEqual(resumed, { ok: true, resumed: 0 });
        return { related: true, transcript: true, finishedSaveLeftAlone: true };
      } finally {
        await purge(query, [id]);
      }
    },
  },
  {
    id: "ui.pond-2-12-5-1-tour",
    queries: ["settings.getPrefs", "settings.setPrefs"],
    async verify(controls) {
      const { query, run, waitFor, mode, snapshot, exercised } = controls;
      const { navigate } = createNavigation(controls);
      const before = (await query("settings.getPrefs")).system.language;
      const body = "document.body.innerText";
      // The new language can reload the page before the browser has the host's answer, so none is awaited.
      const setLanguage = async (language) => {
        await waitFor("Boolean(window.pond)");
        await run(
          `void window.pond.query('settings.setPrefs', ${JSON.stringify({ system: { language } })}).catch(() => {}); true`,
        );
        exercised("settings.setPrefs");
      };
      try {
        await navigate(
          "/settings/general",
          `document.querySelector('[role=dialog]') && ${body}.includes('Language')`,
        );
        await snapshot(`${mode}-settings-dialog-language`);
        // Sync holds bucket keys and the Pond account, so only the host shows it.
        assert.equal(
          await run(
            "Array.from(document.querySelectorAll('[role=dialog] a, [role=dialog] button')).some((node) => node.textContent.trim() === 'Sync')",
          ),
          mode !== "web",
        );
        // A new language reloads the window and reopens Settings where it was.
        await setLanguage("ko");
        await waitFor(
          `document.querySelector('[role=dialog]') && ${body}.includes('언어')`,
          30_000,
        );
        assert.equal(await run(`/\\bPond\\b/.test(${body})`), false);
        await snapshot(`${mode}-settings-korean`);
        await setLanguage(before);
        await waitFor(
          `document.querySelector('[role=dialog]') && ${body}.includes('Language')`,
          30_000,
        );
        await navigate("/", LIBRARY_READY);
        return { settingsDialog: true, syncHostOnly: true, korean: true };
      } finally {
        await setLanguage(before);
      }
    },
  },
];
