const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const nodePath = require("node:path");
const {
  byCodeUnit,
  deviceFile,
  deviceImage,
  eventually,
  importImage,
  pngBytes,
  purge,
} = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

const LIBRARY_READY = "document.querySelector('[data-library-search]')";

/** Builds a one-page PDF whose text layer holds `words`, with a correct cross-reference table. */
function pdfWith(words) {
  const stream = `BT /F1 18 Tf 72 720 Td (${words}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets)
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

/** The page's own Note editor, whichever surface hosts it. */
const editorHas = (text) =>
  `Array.from(document.querySelectorAll('[contenteditable="true"]')).some((node) => node.innerText.includes(${JSON.stringify(text)}))`;

/** Pond 2.9 additions (upstream v2.8.7 through v2.9.3). */
/** Pond's document-text worker pauses on battery, so extraction can only be proven on AC power. */
function onBatteryPower() {
  if (process.platform !== "darwin") return false;
  try {
    return execFileSync("pmset", ["-g", "batt"], {
      encoding: "utf8",
    }).includes("'Battery Power'");
  } catch {
    return false;
  }
}

exports.upstream29Cases = [
  {
    id: "notes.versions-links-and-files",
    queries: [
      "saves.createManual",
      "saves.writeNote",
      "saves.readNote",
      "saves.listNoteVersions",
      "saves.readNoteVersion",
      "saves.restoreNoteVersion",
      "saves.mentionedBy",
      "saves.addNoteFiles",
      "saves.importFiles",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, run, nonce, mode } = controls;
      const { navigate } = createNavigation(controls);
      const title = `E2E Note ${nonce}`;
      const ids = [];
      try {
        ids.push(
          ...(await importImage(
            controls,
            `note-target-${nonce}.png`,
            `note-target-${nonce}`,
          )),
        );
        const [target] = ids;
        // New Note makes a text Save, then writes its Markdown into the Note's file.
        const created = await query("saves.createManual", {
          title,
          note: null,
          mediaType: "text",
        });
        assert.equal(created.ok, true, JSON.stringify(created));
        ids.push(created.id);
        const first = `# ${title}\n\nFirst draft links [the study](pond://item/${target}).\n`;
        const second = `# ${title}\n\nSecond draft drops the link.\n`;
        assert.deepEqual(
          await query("saves.writeNote", { id: created.id, markdown: first }),
          { ok: true },
        );
        // A Note linking a Save shows up in that Save's Mentioned In.
        await eventually(
          () => query("saves.mentionedBy", { id: target }),
          (value) => value.ids.includes(created.id),
          "Note listed as mentioning the Save",
        );
        await navigate(
          `/?save=${encodeURIComponent(target)}`,
          `document.querySelector('[aria-label="Mentioned In"]')?.textContent.includes(${JSON.stringify(title)})`,
        );

        // The text an edit replaces is kept as a version that can be restored.
        assert.deepEqual(
          await query("saves.writeNote", { id: created.id, markdown: second }),
          { ok: true },
        );
        const listed = await query("saves.listNoteVersions", {
          id: created.id,
        });
        assert.equal(listed.ok, true, JSON.stringify(listed));
        assert.equal(listed.versions.length, 1);
        const version = await query("saves.readNoteVersion", {
          id: created.id,
          name: listed.versions[0].name,
        });
        assert.equal(version.ok, true, JSON.stringify(version));
        assert.ok(version.source.includes("First draft"), version.source);
        assert.deepEqual(
          await query("saves.restoreNoteVersion", {
            id: created.id,
            name: listed.versions[0].name,
          }),
          { ok: true },
        );
        const restored = await query("saves.readNote", { id: created.id });
        assert.equal(restored.ok, true, JSON.stringify(restored));
        assert.ok(restored.markdown.includes("First draft"), restored.markdown);
        // Restoring keeps the replaced text too, so nothing is lost.
        assert.equal(
          (await query("saves.listNoteVersions", { id: created.id })).versions
            .length,
          2,
        );

        // A file reaches the Note from the visiting device: a host path on desktop, an upload in the browser.
        const picture = await deviceImage(
          controls,
          `note-picture-${nonce}.png`,
          await pngBytes(run, `note-picture-${nonce}`),
        );
        const added = await query("saves.addNoteFiles", {
          id: created.id,
          paths: [picture],
        });
        assert.equal(added.ok, true, JSON.stringify(added));
        assert.equal(added.files.length, 1);
        assert.equal(added.files[0].image, true);
        assert.equal(added.files[0].name, `note-picture-${nonce}.png`);
        const [note] = await query("saves.getMany", { ids: [created.id] });
        assert.ok(
          note.files.some((file) => file.path === added.files[0].path),
          JSON.stringify(note.files),
        );

        await navigate(
          `/?save=${encodeURIComponent(created.id)}`,
          editorHas("First draft"),
        );
        await controls.snapshot(`${mode}-note-restored`);
        await navigate(
          "/notes",
          `document.querySelector('[data-save-id="${created.id}"]')`,
        );
        await navigate("/", LIBRARY_READY);
        return {
          mentionedIn: true,
          versionsKept: 2,
          restored: true,
          fileAdded: "image",
        };
      } finally {
        await purge(query, ids);
      }
    },
  },
  {
    id: "explore.map-facets-and-focus",
    queries: [
      "folders.create",
      "folders.delete",
      "saves.importFiles",
      "explore.layout",
      "explore.facets",
      "explore.neighbours",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, run, nonce, mode } = controls;
      const { navigate } = createNavigation(controls);
      const ids = [];
      let folder = null;
      try {
        folder = await query("folders.create", {
          name: `E2E Explore ${nonce}`,
        });
        for (const index of [0, 1])
          ids.push(
            ...(await importImage(
              controls,
              `explore-${index}-${nonce}.png`,
              `explore-${index}-${nonce}`,
              { folderIds: [folder.id] },
            )),
          );
        // The map's columns are typed arrays; they must arrive typed on both transports.
        const layout = await eventually(
          () =>
            run(
              `window.pond.query('explore.layout', { folderId: ${JSON.stringify(folder.id)} }).then((map) => ({ arranging: map.arranging, ids: map.ids, typed: map.cols instanceof Int32Array && map.rows instanceof Int32Array && map.aspects instanceof Float32Array && map.colors instanceof Int32Array, lengths: [map.cols.length, map.rows.length, map.aspects.length, map.colors.length] }))`,
            ),
          (map) => (map.arranging ? null : map),
          "Explore map laid out",
        );
        controls.exercised("explore.layout");
        assert.deepEqual(
          [...layout.ids].sort(byCodeUnit),
          [...ids].sort(byCodeUnit),
        );
        assert.equal(layout.typed, true);
        assert.deepEqual(layout.lengths, [2, 2, 2, 2]);
        const facets = await run(
          `window.pond.query('explore.facets', { folderId: ${JSON.stringify(folder.id)} }).then((facets) => ({ ids: facets.ids, typed: facets.savedAt instanceof Float64Array && facets.kind.of instanceof Int32Array, kinds: Array.from(facets.kind.of, (index) => facets.kind.labels[index] ?? null) }))`,
        );
        controls.exercised("explore.facets");
        assert.deepEqual(
          [...facets.ids].sort(byCodeUnit),
          [...ids].sort(byCodeUnit),
        );
        assert.equal(facets.typed, true);
        assert.deepEqual(facets.kinds, ["image", "image"]);
        const neighbours = await query("explore.neighbours", {
          saveId: ids[0],
          folderId: folder.id,
        });
        assert.ok(Array.isArray(neighbours.ids));
        assert.ok(!neighbours.ids.includes(ids[0]));

        // The map draws in WebGL2. Since 2.10 it flies to the focused Save without a DOM marker, so only the draw is checked.
        await navigate(
          `/explore?folder=${encodeURIComponent(folder.id)}&focus=${encodeURIComponent(ids[0])}`,
          "document.querySelector('[data-explore-ready]')",
        );
        assert.equal(
          await run(
            "document.body.innerText.includes('Explore couldn’t draw this map.')",
          ),
          false,
        );
        await controls.snapshot(`${mode}-explore`);
        await navigate("/", LIBRARY_READY);
        return { placed: 2, typedColumns: true, kinds: "image", drawn: true };
      } finally {
        await purge(query, ids);
        if (folder) await query("folders.delete", { id: folder.id });
      }
    },
  },
  {
    id: "memory.view-cites-and-confirm",
    queries: [
      "saves.importFiles",
      "memory.view",
      "memory.correct",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, waitFor, click, nonce, mode, root } = controls;
      const { navigate, clickText } = createNavigation(controls);
      const id = `e2e-${nonce}`;
      const title = `E2E memory ${nonce}`;
      const file = nodePath.join(root, "memory", `${id}.md`);
      const ids = [];
      try {
        ids.push(
          ...(await importImage(
            controls,
            `memory-${nonce}.png`,
            `memory-${nonce}`,
          )),
        );
        // Memory is plain Markdown in the Library, so a file written outside Pond is picked up.
        mkdirSync(nodePath.dirname(file), { recursive: true });
        writeFileSync(
          file,
          `---\nversion: 1\nid: ${id}\nkind: preference\nscope: global\nrecordedAt: ${new Date().toISOString()}\nactor: user\nsaves: [${ids[0]}]\n---\n\n# ${title}\n\nPrefers solid colour studies.\n`,
        );
        const view = await eventually(
          () => query("memory.view"),
          (value) =>
            value.units.some((unit) => unit.id === id) ? value : null,
          "Memory unit indexed",
        );
        const unit = view.units.find((entry) => entry.id === id);
        assert.equal(unit.title, title);
        assert.deepEqual(unit.saves, [ids[0]]);
        assert.ok(view.saves.some((save) => save.id === ids[0]));

        await navigate(
          "/memory",
          `document.querySelector('[aria-label="Memories"]')?.textContent.includes(${JSON.stringify(title)})`,
        );
        await clickText('[aria-label="Memories"] li', title);
        await waitFor(
          `document.querySelector('[aria-label="Memory Details"]')?.textContent.includes(${JSON.stringify(title)})`,
        );
        await click('[aria-label="Memory Actions"]');
        await clickText('[role="menuitem"]', "Confirm");
        // The correction is written back into the file, which stays the source of truth.
        await eventually(
          async () => readFileSync(file, "utf8"),
          (text) => /\nconfirmedAt: /.test(text),
          "confirmedAt written to the memory file",
        );
        const confirmed = (await query("memory.view")).units.find(
          (entry) => entry.id === id,
        );
        assert.ok(confirmed.confirmedAt, JSON.stringify(confirmed));
        controls.exercised("memory.correct");
        await controls.snapshot(`${mode}-memory-confirmed`);
        assert.deepEqual(
          await query("memory.correct", { action: "forget", id }),
          {
            ok: true,
          },
        );
        assert.ok(
          (await query("memory.view")).units.find((entry) => entry.id === id)
            .forgottenAt,
        );
        await navigate("/", LIBRARY_READY);
        return {
          indexed: true,
          citesSave: true,
          confirmed: true,
          forgotten: true,
        };
      } finally {
        rmSync(file, { force: true });
        await purge(query, ids);
      }
    },
  },
  {
    id: "pdf.text-search-and-excerpt",
    queries: [
      "saves.importFiles",
      "saves.documentExcerpt",
      "saves.searchFts",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, waitFor, click, type, nonce, mode } = controls;
      const { navigate } = createNavigation(controls);
      // A word only this PDF's text layer holds, so search can only find it there.
      const word = `quillwort${nonce.replaceAll("-", "").slice(0, 10)}`;
      const ids = [];
      try {
        const path = await deviceFile(
          controls,
          `pdf-${nonce}.pdf`,
          pdfWith(`Field notes about ${word} growth`).toString("base64"),
          "application/pdf",
        );
        const imported = await query("saves.importFiles", { paths: [path] });
        assert.equal(imported.ok, true, JSON.stringify(imported));
        ids.push(...imported.ids);
        if (onBatteryPower()) {
          // Pond reads document text only on AC power, so on battery the excerpt stays empty by design.
          const pending = await query("saves.documentExcerpt", { id: ids[0] });
          assert.equal(pending.id, ids[0]);
          const searched = await query("saves.searchFts", { q: word });
          assert.ok(Array.isArray(searched.ids));
          console.log(
            `E2E_CASE_SKIPPED ${mode} pdf text extraction: the Mac is on battery`,
          );
          return { extracted: "skipped on battery", searchFinds: "skipped" };
        }
        const excerpt = await eventually(
          () => query("saves.documentExcerpt", { id: ids[0] }),
          (value) => (value.text?.includes(word) ? value : null),
          "PDF text extracted",
          60_000,
        );
        assert.equal(excerpt.id, ids[0]);
        const found = await query("saves.searchFts", { q: word });
        assert.deepEqual(found.ids, ids);

        await navigate("/", LIBRARY_READY);
        // Right after a browser load, the Library can reset its search once; type again if the word didn't stay.
        const searchHolds = `document.querySelector('[data-library-search]')?.innerText.includes(${JSON.stringify(word)})`;
        for (let attempt = 0; ; attempt++) {
          await click("[data-library-search]");
          await type(word);
          try {
            await waitFor(searchHolds, 5000);
            break;
          } catch (error) {
            if (attempt > 0) throw error;
          }
        }
        await waitFor(
          `document.querySelectorAll('[data-save-id]').length === 1 && Boolean(document.querySelector('[data-save-id="${ids[0]}"]'))`,
        );
        await controls.snapshot(`${mode}-pdf-search`);
        await navigate("/", LIBRARY_READY);
        return { extracted: true, searchFinds: true };
      } finally {
        await purge(query, ids);
      }
    },
  },
];
