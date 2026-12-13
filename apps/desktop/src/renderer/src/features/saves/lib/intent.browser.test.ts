import type { BulkEdit } from "@shared/bulk-contracts";
import type { WireSyncAction } from "@shared/wire";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NO_INTENT, tagGroupsSnapshot } from "@/features/tags";
import { bridge } from "@/shared/test/pond-bridge";
import { pool } from "../state/pool";
import type { Save } from "../types";
import { setIntent } from "./intent";
import { buildIntentItem } from "./menu/intent";
import { normalise, SavePatchSchema } from "./reconcile";

const ids = ["one", "two"];
const intents = ["Recreate", "Analyze", "Watch", "Reference"];

const intentGroup = {
  id: "intent",
  name: "Intent",
  description: null,
  color: null,
  sortOrder: 0,
  collapsed: false,
  createdAt: new Date(0),
  tagIds: intents.map((name) => name.toLowerCase()),
  tagNames: intents,
};

const membershipChange: WireSyncAction = {
  id: 1,
  batchId: null,
  modelName: "tag_group_member",
  modelId: "intent",
  action: "I",
  data: null,
  prevData: null,
  actor: "user",
  actorReason: null,
  createdAt: 0,
};

let groups: Array<typeof intentGroup> = [];
let calls: Array<[string, unknown]> = [];
let edits: Array<BulkEdit["operation"]> = [];

function seed(id: string): void {
  const save = normalise(
    SavePatchSchema.parse({ id, url: `https://${id}.test`, tags: ["poster"] }),
  );
  if (!save) throw new Error("Fixture must produce a save");
  pool.upsert(save);
}

function tagEdits(): Array<BulkEdit["operation"]> {
  return edits;
}

function saveOf(id: string): Save {
  const save = pool.get(id);
  if (!save) throw new Error(`Missing ${id}`);
  return save;
}

beforeEach(() => {
  calls = [];
  edits = [];
  pool.clear();
  for (const id of ids) seed(id);
  bridge.use({
    query: {
      "tagGroups.list": () => groups,
      "saves.bulkEdit": (input) => {
        edits.push(input.operation);
        return { changed: ids.length, undoId: null };
      },
      "tagGroups.create": (input) => {
        calls.push(["tagGroups.create", input]);
        return { ok: true, id: "intent" };
      },
      "tags.list": () => [
        {
          id: "recreate",
          name: "Recreate",
          description: null,
          starred: false,
          archived: false,
          lastUsedAt: null,
          usageCount: 2,
          createdAt: new Date(0),
        },
      ],
      "tags.create": (input) => {
        calls.push(["tags.create", input]);
        return { ok: true };
      },
      "tagGroups.addTags": (input) => {
        calls.push(["tagGroups.addTags", input]);
        return { ok: true, affected: 1 };
      },
    },
  });
});

afterEach(() => {
  pool.clear();
});

it("creates the Intent group the first time an intent is picked, then switches and clears it", async () => {
  await setIntent(ids, "Recreate");
  expect(tagEdits()).toEqual([
    { kind: "tags", tags: ["Recreate"], mode: "add" },
  ]);
  // The group starts with every default, so the other choices stay listed.
  expect(calls).toEqual([
    ["tagGroups.create", { name: "Intent" }],
    ["tags.create", { name: "Analyze" }],
    ["tags.create", { name: "Watch" }],
    ["tags.create", { name: "Reference" }],
    ["tagGroups.addTags", { tags: intents, group: "Intent" }],
  ]);
  expect(pool.get("one")?.tags).toEqual(["poster", "Recreate"]);

  groups = [intentGroup];
  bridge.emit("onSyncAction", membershipChange);
  await vi.waitFor(() => expect(tagGroupsSnapshot()).toHaveLength(1));
  pool.upsert({ ...saveOf("two"), tags: ["poster", "Recreate"] });
  calls = [];
  edits = [];

  await setIntent(ids, "Watch");
  expect(tagEdits()).toEqual([
    {
      kind: "tags",
      tags: ["Recreate", "Analyze", "Reference"],
      mode: "remove",
    },
    { kind: "tags", tags: ["Watch"], mode: "add" },
  ]);
  expect(calls).toEqual([]);
  expect(pool.get("one")?.tags).toEqual(["poster", "Watch"]);
  expect(pool.get("two")?.tags).toEqual(["poster", "Watch"]);

  const item = buildIntentItem(ids, false);
  if (item.type !== "submenu") throw new Error("Set Intent is a submenu");
  expect(item.label).toBe("Set Intent");
  const [radio] = item.items;
  if (radio?.type !== "radio") throw new Error("Set Intent lists a radio");
  expect(radio.value).toBe("Watch");
  expect(radio.options.map((option) => option.label)).toEqual([
    ...intents,
    "None",
  ]);
  edits = [];

  radio.onValueChange(NO_INTENT);
  await vi.waitFor(() =>
    expect(tagEdits()).toEqual([
      { kind: "tags", tags: intents, mode: "remove" },
    ]),
  );
  expect(pool.get("one")?.tags).toEqual(["poster"]);
});

it("shows a mixed selection with nothing checked and hides for Saves in the Trash", () => {
  pool.upsert({ ...saveOf("one"), tags: ["Watch"] });
  const item = buildIntentItem(ids, false);
  if (item.type !== "submenu") throw new Error("Set Intent is a submenu");
  const [radio] = item.items;
  if (radio?.type !== "radio") throw new Error("Set Intent lists a radio");
  expect(radio.value).toBeNull();
  const trashed = buildIntentItem(ids, true);
  expect("hidden" in trashed && trashed.hidden).toBe(true);
});

it("puts back the previous tags when the edit fails", async () => {
  bridge.use({
    query: {
      "saves.bulkEdit": () => {
        throw new Error("offline");
      },
    },
  });
  await setIntent(ids, "Analyze");
  expect(pool.get("one")?.tags).toEqual(["poster"]);
});
