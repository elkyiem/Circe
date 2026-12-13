const assert = require("node:assert/strict");
const { eventually, importImage, purge } = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

const LIBRARY_READY = "document.querySelector('[data-library-search]')";
const EXPLORE_READY = "document.querySelector('[data-explore-ready]')";
const LABELS = "[role='switch'][aria-label='Labels']";

/** The Labels switch as the open Organize panel shows it, or null while the panel is closed. */
const LABELS_STATE = `(() => { const node = document.querySelector(${JSON.stringify(LABELS)}); return node ? { checked: node.getAttribute('aria-checked'), disabled: node.hasAttribute('data-disabled') || node.getAttribute('aria-disabled') === 'true' } : null; })()`;

/** Picks an option of one of the Organize panel's dropdowns, as the pointer would. */
async function choose(controls, label, option) {
  const { clickText } = createNavigation(controls);
  await controls.click(`[role='combobox'][aria-label='${label}']`);
  await clickText("[role='option']", option);
  await controls.waitFor(
    `document.querySelector("[role='combobox'][aria-label='${label}']")?.textContent.trim() === ${JSON.stringify(option)}`,
  );
}

async function openOrganize(controls) {
  await controls.click("button[aria-label='Organize']");
  await controls.waitFor(
    `Boolean(document.querySelector(${JSON.stringify(LABELS)}))`,
  );
}

async function closeOrganize(controls) {
  await controls.run(
    "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))",
  );
  await controls.waitFor(`!document.querySelector(${JSON.stringify(LABELS)})`);
}

/** Circé: Explore names the themes of a map arranged by meaning. */
exports.circeExploreLabelCases = [
  {
    id: "explore.theme-labels-query",
    queries: [
      "folders.create",
      "folders.delete",
      "saves.importFiles",
      "explore.layout",
      "explore.themes",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, run, nonce } = controls;
      const ids = [];
      let folder = null;
      try {
        folder = await query("folders.create", {
          name: `E2E Themes ${nonce}`,
        });
        for (const index of [0, 1])
          ids.push(
            ...(await importImage(
              controls,
              `themes-${index}-${nonce}.png`,
              `themes-${index}-${nonce}`,
              { folderIds: [folder.id] },
            )),
          );
        const scope = { folderId: folder.id };
        const layout = await eventually(
          () => query("explore.layout", scope),
          (map) => (map.arranging ? null : map),
          "Explore map laid out",
        );
        // The host answers for the same map the renderer draws: same scope and layout version.
        const themes = await query("explore.themes", scope);
        assert.equal(themes.scope, layout.scope);
        assert.equal(themes.version, layout.version);
        assert.ok(Array.isArray(themes.themes));
        for (const theme of themes.themes) {
          assert.match(theme.label, /^.{1,40}$/u);
          assert.ok(layout.ids.includes(theme.anchor));
          assert.ok(theme.count >= 6);
        }
        // Two Saves, with or without vectors, are far below a map with themes: none is invented.
        assert.deepEqual(themes.themes, []);
        // The renderer's own call goes through the same transport as the page (IPC or the browser allowlist).
        const fromPage = await run(
          `window.pond.query('explore.themes', ${JSON.stringify(scope)}).then((answer) => ({ scope: answer.scope, version: answer.version, themes: answer.themes }))`,
        );
        assert.deepEqual(fromPage, themes);
        controls.exercised("explore.themes");
        // The boundary rejects a malformed scope.
        await assert.rejects(query("explore.themes", { folderId: "" }));
        return { sameScopeAsLayout: true, themes: themes.themes.length };
      } finally {
        await purge(query, ids);
        if (folder) await query("folders.delete", { id: folder.id });
      }
    },
  },
  {
    id: "explore.labels-switch",
    queries: [
      "folders.create",
      "folders.delete",
      "saves.importFiles",
      "explore.layout",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, run, nonce, mode } = controls;
      const { navigate } = createNavigation(controls);
      const ids = [];
      let folder = null;
      try {
        folder = await query("folders.create", {
          name: `E2E Labels ${nonce}`,
        });
        ids.push(
          ...(await importImage(
            controls,
            `labels-${nonce}.png`,
            `labels-${nonce}`,
            { folderIds: [folder.id] },
          )),
        );
        await eventually(
          () => query("explore.layout", { folderId: folder.id }),
          (map) => (map.arranging ? null : map),
          "Explore map laid out",
        );
        await navigate(
          `/explore?folder=${encodeURIComponent(folder.id)}`,
          EXPLORE_READY,
        );

        // Labels are on by default for Group By Meaning.
        await openOrganize(controls);
        assert.deepEqual(await run(LABELS_STATE), {
          checked: "true",
          disabled: false,
        });
        await controls.snapshot(`${mode}-explore-labels-switch`);

        // Turned off, they stay off when the panel opens again.
        await controls.click(LABELS);
        await controls.waitFor(
          `document.querySelector(${JSON.stringify(LABELS)})?.getAttribute('aria-checked') === 'false'`,
        );
        await closeOrganize(controls);
        assert.equal(
          await run(
            "document.querySelectorAll('[data-explore-theme-label]').length",
          ),
          0,
        );
        await openOrganize(controls);
        assert.equal((await run(LABELS_STATE)).checked, "false");

        // Any other grouping greys the switch out; Meaning brings back the choice made.
        await choose(controls, "Group By", "Source");
        assert.deepEqual(await run(LABELS_STATE), {
          checked: "false",
          disabled: true,
        });
        await choose(controls, "Group By", "Meaning");
        assert.deepEqual(await run(LABELS_STATE), {
          checked: "false",
          disabled: false,
        });
        await controls.click(LABELS);
        await controls.waitFor(
          `document.querySelector(${JSON.stringify(LABELS)})?.getAttribute('aria-checked') === 'true'`,
        );
        await closeOrganize(controls);

        // A one-Save map has no themes, so nothing is drawn even with Labels on, and the map still draws.
        assert.equal(
          await run(
            "document.querySelectorAll('[data-explore-theme-label]').length",
          ),
          0,
        );
        assert.equal(
          await run(
            "document.body.innerText.includes('Explore couldn’t draw this map.')",
          ),
          false,
        );
        await navigate("/", LIBRARY_READY);
        return { defaultOn: true, keptOff: true, meaningOnly: true };
      } finally {
        await purge(query, ids);
        if (folder) await query("folders.delete", { id: folder.id });
      }
    },
  },
];
