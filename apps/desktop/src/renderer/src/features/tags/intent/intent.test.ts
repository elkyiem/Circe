import { describe, expect, it } from "vitest";
import {
  applyIntentChange,
  DEFAULT_INTENTS,
  findIntentGroup,
  intentSeed,
  intentSet,
  missingTags,
  NO_INTENT,
  planIntentChange,
  selectionIntent,
} from "./intent";

const group = (name: string, tagNames: Array<string>) => ({ name, tagNames });

describe("intentSet", () => {
  it("offers the defaults before the group exists", () => {
    expect(intentSet([group("Design", ["Poster"])])).toEqual({
      group: null,
      members: [],
      choices: [...DEFAULT_INTENTS],
    });
  });

  it("finds the group by name, ignoring case", () => {
    const groups = [group("Design", []), group("intent", ["Recreate"])];
    expect(findIntentGroup(groups)?.name).toBe("intent");
    expect(intentSet(groups).group).toBe("intent");
  });

  it("lists renamed and added tags from the group", () => {
    const set = intentSet([
      group("Intent", ["Rebuild", "Analyze", "Read Later", "analyze"]),
    ]);
    expect(set.members).toEqual(["Rebuild", "Analyze", "Read Later"]);
    expect(set.choices).toEqual(set.members);
  });

  it("falls back to the defaults while the group is empty", () => {
    const set = intentSet([group("Intent", [])]);
    expect(set.group).toBe("Intent");
    expect(set.members).toEqual([]);
    expect(set.choices).toEqual([...DEFAULT_INTENTS]);
  });
});

describe("planIntentChange", () => {
  const members = ["Recreate", "Analyze", "Watch"];

  it("replaces every other intent with the chosen one", () => {
    expect(planIntentChange(members, "analyze")).toEqual({
      remove: ["Recreate", "Watch"],
      add: "analyze",
    });
  });

  it("removes every intent for None", () => {
    expect(planIntentChange(members, null)).toEqual({
      remove: members,
      add: null,
    });
  });

  it("removes nothing before the group exists", () => {
    expect(planIntentChange([], "Recreate")).toEqual({
      remove: [],
      add: "Recreate",
    });
  });
});

describe("applyIntentChange", () => {
  it("swaps the intent and keeps other tags", () => {
    const change = planIntentChange(["Recreate", "Watch"], "Watch");
    expect(applyIntentChange(["poster", "recreate"], change)).toEqual([
      "poster",
      "Watch",
    ]);
  });

  it("does not add a tag the Save already has in another case", () => {
    const change = planIntentChange(["Watch"], "Watch");
    expect(applyIntentChange(["watch"], change)).toEqual(["watch"]);
  });

  it("clears the intent for None", () => {
    const change = planIntentChange(["Recreate", "Watch"], null);
    expect(applyIntentChange(["Watch", "poster"], change)).toEqual(["poster"]);
  });
});

describe("selectionIntent", () => {
  const members = ["Recreate", "Watch"];

  it("returns the shared intent in the group's spelling", () => {
    expect(selectionIntent([["recreate"], ["Recreate", "x"]], members)).toBe(
      "Recreate",
    );
  });

  it("returns None when no Save has an intent", () => {
    expect(selectionIntent([["poster"], []], members)).toBe(NO_INTENT);
  });

  it("checks nothing for a mixed or unloaded selection", () => {
    expect(selectionIntent([["Recreate"], ["Watch"]], members)).toBeNull();
    expect(selectionIntent([["Recreate"], undefined], members)).toBeNull();
  });
});

describe("seeding the group", () => {
  it("starts with the picked intent, then the other defaults once", () => {
    expect(intentSeed("watch")).toEqual([
      "watch",
      "Recreate",
      "Analyze",
      "Reference",
    ]);
    expect(intentSeed("Moodboard")).toEqual(["Moodboard", ...DEFAULT_INTENTS]);
  });

  it("creates only the tags that do not exist yet", () => {
    expect(
      missingTags(["Recreate", "Analyze", "Watch"], ["analyze", "poster"]),
    ).toEqual(["Recreate", "Watch"]);
  });
});
