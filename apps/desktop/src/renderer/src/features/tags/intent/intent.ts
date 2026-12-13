/**
 * Intent records why a Save was kept: Recreate, Analyze, Watch or Reference.
 * Intents are ordinary tags inside one tag group, so filters, typed `tags:`
 * search, rules, smart folders, the CLI and MCP all work with them unchanged.
 */

/** The group that holds the intent tags; matched by name, ignoring case. */
export const INTENT_GROUP = "Intent";

/** Offered until the group exists or while it holds no tags. */
export const DEFAULT_INTENTS: ReadonlyArray<string> = [
  "Recreate",
  "Analyze",
  "Watch",
  "Reference",
];

/** Radio value for "None". Tag names drop `_`, so no tag can collide with it. */
export const NO_INTENT = "__none";

interface GroupLike {
  name: string;
  tagNames: ReadonlyArray<string>;
}

export interface IntentSet {
  /** The group's real name, or null before anyone picked an intent. */
  group: string | null;
  /** The tags the group holds today: the only tags that count as an intent. */
  members: Array<string>;
  /** What the pickers list: the group's tags, or the defaults while it has none. */
  choices: Array<string>;
}

export interface IntentChange {
  /** Intent tags to take off, so a Save keeps one intent at most. */
  remove: Array<string>;
  /** The intent to put on, or null for "None". */
  add: string | null;
}

function key(name: string): string {
  return name.trim().toLowerCase();
}

function uniqueNames(names: ReadonlyArray<string>): Array<string> {
  const seen = new Set<string>();
  const out: Array<string> = [];
  for (const name of names) {
    const trimmed = name.trim();
    if (!trimmed || seen.has(key(trimmed))) continue;
    seen.add(key(trimmed));
    out.push(trimmed);
  }
  return out;
}

export function findIntentGroup<T extends GroupLike>(
  groups: ReadonlyArray<T>,
): T | null {
  const wanted = key(INTENT_GROUP);
  return groups.find((group) => key(group.name) === wanted) ?? null;
}

/** Lists renamed and added tags as they are, because the group is the source of truth. */
export function intentSet(groups: ReadonlyArray<GroupLike>): IntentSet {
  const group = findIntentGroup(groups);
  const members = uniqueNames(group?.tagNames ?? []);
  return {
    group: group?.name ?? null,
    members,
    choices: members.length > 0 ? members : [...DEFAULT_INTENTS],
  };
}

/** The tags a new Intent group starts with: the picked one first, then the defaults. */
export function intentSeed(picked: string): Array<string> {
  return uniqueNames([picked, ...DEFAULT_INTENTS]);
}

/** The names no tag holds yet, ignoring case, since a group can only hold existing tags. */
export function missingTags(
  wanted: ReadonlyArray<string>,
  existing: ReadonlyArray<string>,
): Array<string> {
  const known = new Set(existing.map(key));
  return uniqueNames(wanted).filter((name) => !known.has(key(name)));
}

/** Removes every other intent, so switching replaces rather than stacks. */
export function planIntentChange(
  members: ReadonlyArray<string>,
  next: string | null,
): IntentChange {
  const add = next?.trim() || null;
  const keep = add ? key(add) : null;
  return {
    remove: uniqueNames(members).filter((name) => key(name) !== keep),
    add,
  };
}

/** The Save's tags after the change, for the optimistic update. */
export function applyIntentChange(
  tags: ReadonlyArray<string>,
  change: IntentChange,
): Array<string> {
  const removed = new Set(change.remove.map(key));
  const next = tags.filter((tag) => !removed.has(key(tag)));
  if (change.add && !next.some((tag) => key(tag) === key(change.add ?? ""))) {
    next.push(change.add);
  }
  return next;
}

/** The group's spelling of the first intent the tags carry, or null. */
function intentOf(
  tags: ReadonlyArray<string>,
  members: ReadonlyArray<string>,
): string | null {
  const present = new Set(tags.map(key));
  return members.find((name) => present.has(key(name))) ?? null;
}

/**
 * The radio value for a selection: the shared intent, `NO_INTENT` when none
 * has one, or null when they differ or a Save is not loaded.
 */
export function selectionIntent(
  tagLists: ReadonlyArray<ReadonlyArray<string> | undefined>,
  members: ReadonlyArray<string>,
): string | null {
  let shared: string | null = null;
  for (const tags of tagLists) {
    if (!tags) return null;
    const value = intentOf(tags, members) ?? NO_INTENT;
    if (shared === null) shared = value;
    else if (shared !== value) return null;
  }
  return shared;
}
