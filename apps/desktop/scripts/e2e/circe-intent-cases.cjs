const assert = require("node:assert/strict");
const { eventually, importImage, purge } = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

const SEARCH = "[data-library-search]";
const LIBRARY_READY = `document.querySelector('${SEARCH}')`;
const GROUP = "Intent";
const INTENTS = ["Recreate", "Analyze", "Watch", "Reference"];

const card = (id) => `[data-save-id="${id}"]`;
const shown = (id) => `Boolean(document.querySelector('${card(id)}'))`;
const lower = (name) => name.toLowerCase();

async function intentGroups(query) {
  return (await query("tagGroups.list")).filter(
    (group) => lower(group.name) === lower(GROUP),
  );
}

async function tagsOf(query, ids) {
  const out = [];
  for (const id of ids) out.push((await query("saves.get", { id })).tags);
  return out;
}

/** Waits until every Save carries exactly `expected` among the intent tags. */
async function expectIntent(query, ids, expected) {
  await eventually(
    () => tagsOf(query, ids),
    (lists) =>
      lists.every((tags) => {
        const intents = tags.filter((tag) =>
          INTENTS.some((name) => lower(name) === lower(tag)),
        );
        return expected === null
          ? intents.length === 0
          : intents.length === 1 && intents[0] === expected;
      }),
    `intent ${expected ?? "None"} on both Saves`,
  );
}

async function focusSearch({ click, run, waitFor }) {
  await click(SEARCH);
  await run(`document.querySelector('${SEARCH}').focus()`);
  await waitFor(
    `document.activeElement === document.querySelector('${SEARCH}')`,
  );
}

/** Selects both cards like a person: a click, then the second card's selection circle, then a right-click. */
async function openMenuOnBoth(controls, ids) {
  const { click, hover, run, waitFor } = controls;
  const [first, second] = ids;
  await click(`${card(first)} [role="option"]`);
  const centre = await run(
    `(() => { const r = document.querySelector('${card(second)}').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`,
  );
  // The circle only takes the pointer while its card is hovered.
  await hover(centre);
  await click(`${card(second)} [role="checkbox"]`);
  await waitFor(
    `document.querySelectorAll('[data-save-id] [role="option"][aria-selected="true"]').length === 2`,
  );
  await click(`${card(second)} [role="option"]`, 1, "right");
  await waitFor(`document.querySelectorAll('[role^="menuitem"]').length > 0`);
}

async function setIntentFromMenu(controls, ids, intent) {
  const { waitFor } = controls;
  const { clickText } = createNavigation(controls);
  await openMenuOnBoth(controls, ids);
  await clickText('[role^="menuitem"]', "Set Intent");
  await waitFor(
    `document.querySelectorAll('[role="menuitemradio"]').length > 0`,
  );
  await clickText('[role="menuitemradio"]', intent);
  await waitFor(`!document.querySelector('[role="menuitemradio"]')`);
}

/** Circé: Set Intent in the Save context menu stores one intent tag per Save, inside one Intent tag group. */
exports.circeIntentCases = [
  {
    id: "tags.set-intent-from-context-menu",
    queries: [
      "saves.importFiles",
      "saves.get",
      "saves.queryIds",
      "saves.bulkEdit",
      "tagGroups.list",
      "tags.list",
    ],
    async verify(controls) {
      const { query, run, waitFor, nonce, mode } = controls;
      const { navigate } = createNavigation(controls);
      const word = `intent${nonce.replaceAll("-", "")}`;
      const ids = [];
      const groupExisted = (await intentGroups(query)).length > 0;
      const tagsBefore = new Set(
        (await query("tags.list")).map((tag) => lower(tag.name)),
      );
      try {
        ids.push(
          ...(await importImage(controls, `${word}.png`, `${word}-a`)),
          ...(await importImage(controls, `${word}.png`, `${word}-b`)),
        );
        assert.equal(ids.length, 2);

        // Only these two Saves are on screen, so both cards can be reached.
        await navigate("/", LIBRARY_READY);
        await focusSearch(controls);
        await controls.type(`title:${word} `);
        await waitFor(ids.map(shown).join(" && "), 30_000);

        await setIntentFromMenu(controls, ids, "Recreate");
        await expectIntent(query, ids, "Recreate");

        // The group and its tags exist exactly once, created on first use.
        // The page fills the group after it tags the Saves.
        const groups = await eventually(
          () => intentGroups(query),
          (found) =>
            found[0]?.tagNames.length >= INTENTS.length ? found : null,
          "the Intent group holds its tags",
        );
        assert.equal(groups.length, 1, JSON.stringify(groups));
        const members = groups[0].tagNames.map(lower);
        for (const name of INTENTS)
          assert.equal(
            members.filter((member) => member === lower(name)).length,
            1,
            `${name} is in the Intent group once: ${JSON.stringify(members)}`,
          );
        const tags = (await query("tags.list")).map((tag) => lower(tag.name));
        for (const name of INTENTS)
          assert.equal(
            tags.filter((tag) => tag === lower(name)).length,
            1,
            `${name} is one tag`,
          );
        // The page made these calls; the group above proves them.
        if (!groupExisted)
          controls.exercised("tagGroups.create", "tagGroups.addTags");
        await controls.snapshot(`${mode}-intent-recreate`);

        // Switching replaces the intent rather than stacking a second one.
        await setIntentFromMenu(controls, ids, "Watch");
        await expectIntent(query, ids, "Watch");
        assert.equal((await intentGroups(query)).length, 1);

        // The saves are found by filtering on the intent tag, like any tag.
        const filtered = await query("saves.queryIds", {
          query: {
            combinator: "and",
            rules: [{ field: "tags", operator: "some", value: ["Watch"] }],
          },
          sortKey: "title",
          sortDir: "asc",
          limit: 500,
        });
        assert.ok(ids.every((id) => filtered.ids.includes(id)));
        // Keyword search owns `tags:`, so it narrows without turning into a chip.
        await focusSearch(controls);
        await run(
          `document.getSelection().selectAllChildren(document.querySelector('${SEARCH}')); document.getSelection().collapseToEnd()`,
        );
        await controls.type(` tags:Watch `);
        await waitFor(ids.map(shown).join(" && "), 30_000);
        await controls.snapshot(`${mode}-intent-filtered`);

        // None takes the intent off and leaves the group in place.
        await setIntentFromMenu(controls, ids, "None");
        await expectIntent(query, ids, null);
        assert.equal((await intentGroups(query)).length, 1);
        const unfiltered = await query("saves.queryIds", {
          query: {
            combinator: "and",
            rules: [{ field: "tags", operator: "some", value: ["Watch"] }],
          },
          sortKey: "title",
          sortDir: "asc",
          limit: 500,
        });
        assert.ok(ids.every((id) => !unfiltered.ids.includes(id)));

        await navigate("/", LIBRARY_READY);
        return {
          groupCreatedOnce: true,
          switched: true,
          cleared: true,
          foundByTag: true,
        };
      } finally {
        await purge(query, ids);
        // Leave the library as it was, so the other surface's run creates the group again.
        if (!groupExisted) await query("tagGroups.delete", { name: GROUP });
        for (const name of INTENTS)
          if (!tagsBefore.has(lower(name)))
            await query("tags.delete", { name });
      }
    },
  },
];
