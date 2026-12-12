const assert = require("node:assert/strict");
const { eventually, importImage, purge } = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

const LIBRARY_READY = "document.querySelector('[data-library-search]')";

/** Pond 2.10 and 2.11 additions (upstream v2.10.0 through v2.11.0.1). */
exports.upstream211Cases = [
  {
    id: "library.logo-custom-colors",
    queries: ["library.info", "library.identity.update"],
    async verify({ query }) {
      const before = await query("library.info");
      const mark = {
        kind: "icon",
        icon: "rocket",
        color: "#1d3a8a",
        glyph: "#ffcc00",
      };
      try {
        // A custom hex tile and glyph must pass both transports' validation and persist.
        const updated = await query("library.identity.update", {
          icon: "data:image/png;base64,aWNvbg==",
          mark,
        });
        assert.equal(updated.ok, true, JSON.stringify(updated));
        assert.deepEqual((await query("library.info")).mark, mark);
        // Swatch names stay valid, and anything else is refused.
        const swatch = { kind: "icon", icon: "rocket", color: "gold-bright" };
        assert.equal(
          (
            await query("library.identity.update", {
              icon: "data:image/png;base64,aWNvbg==",
              mark: swatch,
            })
          ).ok,
          true,
        );
        assert.deepEqual((await query("library.info")).mark, swatch);
        await assert.rejects(
          query("library.identity.update", {
            icon: "data:image/png;base64,aWNvbg==",
            mark: { ...mark, color: "#XYZ" },
          }),
        );
        return {
          customHex: true,
          glyph: true,
          swatch: true,
          invalidRefused: true,
        };
      } finally {
        await query("library.identity.update", {
          icon: before.icon ?? null,
          mark: before.mark ?? null,
        });
      }
    },
  },
  {
    id: "search.annotation-scope-through-notes",
    queries: ["saves.createManual", "saves.bulkEdit", "saves.queryPage"],
    async verify({ query, nonce }) {
      const needle = `annotationneedle${nonce.replaceAll("-", "")}`;
      const ids = [];
      try {
        const created = await query("saves.createManual", {
          title: `E2E Annotation ${nonce}`,
        });
        assert.equal(created.ok, true);
        ids.push(created.id);
        await query("saves.bulkEdit", {
          ids,
          operation: { kind: "notes", notes: needle },
        });
        // `annotation:` used to search a column that is never filled, so it found nothing.
        const inline = await eventually(
          () =>
            query("saves.queryPage", {
              keywords: `annotation:${needle}`,
              limit: 10,
            }),
          (page) => (page.ids.length > 0 ? page : null),
          "annotation keyword matched",
        );
        assert.deepEqual(inline.ids, ids);
        const scoped = await query("saves.queryPage", {
          keywords: needle,
          keywordScopes: ["annotation"],
          limit: 10,
        });
        assert.deepEqual(scoped.ids, ids);
        return { inlineScope: true, scopeMenu: true };
      } finally {
        await purge(query, ids);
      }
    },
  },
  {
    id: "explore.full-page-from-rail",
    queries: ["saves.importFiles", "explore.layout", "saves.bulkEdit"],
    async verify(controls) {
      const { query, run, click, waitFor, nonce, mode } = controls;
      const { navigate } = createNavigation(controls);
      const ids = [];
      try {
        ids.push(
          ...(await importImage(
            controls,
            `rail-${nonce}.png`,
            `rail-${nonce}`,
          )),
        );
        // Without a folder, Explore maps the whole Library.
        const layout = await eventually(
          () => query("explore.layout", {}),
          (map) => (!map.arranging && map.ids.includes(ids[0]) ? map : null),
          "Library map laid out",
        );
        assert.ok(layout.ids.includes(ids[0]));
        await navigate("/", LIBRARY_READY);
        await click('[aria-label="Explore"]');
        await waitFor(
          "Boolean(document.querySelector('[data-explore-ready]'))",
          30_000,
        );
        assert.equal(
          await run(
            "document.body.innerText.includes('Explore couldn’t draw this map.')",
          ),
          false,
        );
        // Flat and 3D are now one Style dropdown in the Organize panel.
        await click('[aria-label="Organize"]');
        await waitFor(
          "Array.from(document.querySelectorAll('[aria-label=\"Organize\"]')).some((node) => node.tagName !== 'BUTTON' && node.innerText.includes('Style') && node.innerText.includes('Shape'))",
        );
        await controls.snapshot(`${mode}-explore-rail`);
        await run(
          "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
        );
        await navigate("/", LIBRARY_READY);
        return { wholeLibrary: true, fromRail: true, organizePanel: true };
      } finally {
        await purge(query, ids);
      }
    },
  },
];
