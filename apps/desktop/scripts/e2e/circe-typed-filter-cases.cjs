const assert = require("node:assert/strict");
const { importImage, purge } = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

const SEARCH = "[data-library-search]";
const LIBRARY_READY = `document.querySelector('${SEARCH}')`;
const LAYOUT_KEY = "pond.filterLayout";

const shown = (id) =>
  `Boolean(document.querySelector('[data-save-id="${id}"]'))`;
const searchText = `document.querySelector('${SEARCH}').textContent.replace(/\\s+/g, ' ').trim()`;
/** The applied-filters button names how many fields carry a filter. */
const filterCount = `(document.querySelector('[aria-label="Filters"]')?.textContent ?? '')`;

async function focusSearch({ click, run, waitFor }) {
  await click(SEARCH);
  await run(`document.querySelector('${SEARCH}').focus()`);
  await waitFor(
    `document.activeElement === document.querySelector('${SEARCH}')`,
  );
}

/** Circé: `type:image` typed in the library search box becomes a Type chip and narrows the grid. */
exports.circeTypedFilterCases = [
  {
    id: "search.typed-filter-becomes-chip",
    queries: [
      "saves.importFiles",
      "saves.createManual",
      "saves.queryIds",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, run, waitFor, nonce } = controls;
      const { navigate } = createNavigation(controls);
      const word = `typedfilter${nonce.replaceAll("-", "")}`;
      const ids = [];
      const layout = await run(
        `localStorage.getItem(${JSON.stringify(LAYOUT_KEY)})`,
      );
      try {
        const images = [
          ...(await importImage(controls, `${word}.png`, `${word}-a`)),
          ...(await importImage(controls, `${word}.png`, `${word}-b`)),
        ];
        ids.push(...images);
        const note = await query("saves.createManual", {
          title: word,
          note: `${word} note`,
        });
        assert.equal(note.ok, true, JSON.stringify(note));
        ids.push(note.id);

        // The host agrees on the types before the UI is asked to filter by them.
        const typed = await query("saves.queryIds", {
          query: {
            combinator: "and",
            rules: [{ field: "type", operator: "eq", value: "image" }],
          },
          sortKey: "title",
          sortDir: "asc",
          limit: 500,
        });
        assert.ok(images.every((id) => typed.ids.includes(id)));
        assert.ok(
          !typed.ids.includes(note.id),
          "the text save is not an image",
        );

        // The applied layout shows a filter count, which proves a chip without opening the toolbar.
        await run(
          `localStorage.setItem(${JSON.stringify(LAYOUT_KEY)}, 'applied')`,
        );
        await navigate("/", LIBRARY_READY);
        await waitFor(ids.map(shown).join(" && "), 30_000);

        // insertText arrives as one update, like paste: complete tokens convert at once,
        // and keyword search keeps its own `title:` prefix.
        await focusSearch(controls);
        await controls.type(`title:${word} type:image `);
        await waitFor(`${searchText} === ${JSON.stringify(`title:${word}`)}`);
        await waitFor(`${filterCount}.includes('1 Filter')`);
        await waitFor(
          `${images.map(shown).join(" && ")} && !${shown(note.id)}`,
          30_000,
        );

        // An invalid value and a token still being typed stay as text and add no chip.
        await controls.type(" type:banana rating>=");
        await waitFor(`${searchText}.endsWith('type:banana rating>=')`);
        assert.ok((await run(filterCount)).includes("1 Filter"));
        return {
          chip: true,
          narrowed: images.length,
          keywordPrefixKept: true,
          invalidKept: true,
        };
      } finally {
        await run(
          layout === null
            ? `localStorage.removeItem(${JSON.stringify(LAYOUT_KEY)})`
            : `localStorage.setItem(${JSON.stringify(LAYOUT_KEY)}, ${JSON.stringify(layout)})`,
        );
        await navigate("/", LIBRARY_READY);
        await purge(query, ids);
      }
    },
  },
];
