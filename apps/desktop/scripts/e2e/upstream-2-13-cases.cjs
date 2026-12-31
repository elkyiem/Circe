const assert = require("node:assert/strict");
const { purge } = require("./fixtures.cjs");

const rules = (value) => ({
  combinator: "and",
  rules: [{ field: "rating", operator: "gte", value }],
});

/** Pond 2.12.6 through 2.13.0. */
exports.upstream213Cases = [
  {
    id: "saved-views.set-rules",
    queries: ["savedViews.setRules"],
    async verify({ query, nonce }) {
      const smart = await query("savedViews.create", {
        name: `Rules ${nonce}`,
        kind: "smart_folder",
        query: rules(2),
      });
      assert.equal(smart.ok, true, JSON.stringify(smart));
      try {
        await query("savedViews.setRules", { id: smart.id, query: rules(4) });
        const saved = (await query("savedViews.list")).find(
          (view) => view.id === smart.id,
        );
        assert.equal(saved.name, `Rules ${nonce}`);
        assert.equal(saved.query.rules[0].value, 4);
        return { rulesReplaced: true };
      } finally {
        await query("savedViews.delete", { id: smart.id });
      }
    },
  },
  {
    id: "saves.selection-summary",
    queries: ["saves.selectionSummary"],
    async verify({ query, nonce }) {
      const ids = [];
      try {
        for (const name of ["one", "two"]) {
          const created = await query("saves.createManual", {
            title: `Summary ${name} ${nonce}`,
            note: name,
            mediaType: "text",
          });
          assert.equal(created.ok, true, JSON.stringify(created));
          ids.push(created.id);
        }
        const both = await query("saves.selectionSummary", { ids });
        assert.equal(both.count, 2);
        assert.equal(both.favorite, false);
        assert.equal(both.rating, 0);
        return { count: both.count };
      } finally {
        await purge(query, ids);
      }
    },
  },
  {
    id: "library.status-line",
    queries: ["library.status"],
    async verify({ query }) {
      const open = (await query("library.status")).filter(
        (library) => library.active,
      );
      assert.equal(open.length, 1);
      assert.ok(open[0].line.length > 0);
      return { open: true };
    },
  },
  {
    id: "watched-folders.bad-link-refused",
    queries: ["autoImport.addLink", "autoImport.cancelLink"],
    async verify({ query }) {
      const before = await query("autoImport.status");
      assert.deepEqual(
        await query("autoImport.addLink", { link: "https://example.com/a" }),
        { ok: false, reason: "invalid" },
      );
      assert.equal((await query("autoImport.cancelLink")).ok, true);
      assert.deepEqual(await query("autoImport.status"), before);
      return { refused: true };
    },
  },
  {
    id: "settings.text-size",
    queries: ["settings.getPrefs", "settings.setPrefs"],
    async verify({ query, waitFor, snapshot, mode }) {
      const before = (await query("settings.getPrefs")).window.textSize;
      const scale =
        "Number(getComputedStyle(document.documentElement).getPropertyValue('--ds-text-scale'))";
      try {
        await query("settings.setPrefs", { window: { textSize: 16 } });
        await waitFor(`${scale} > 1.1`);
        await snapshot(`${mode}-text-size-16`);
        await query("settings.setPrefs", { window: { textSize: before } });
        await waitFor(`${scale} < 1.1`);
        return { scaled: true };
      } finally {
        await query("settings.setPrefs", { window: { textSize: before } });
      }
    },
  },
];
