import { bulkMutation } from "@/features/saves/lib/mutate";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import {
  applyIntentChange,
  INTENT_GROUP,
  intentSeed,
  intentSet,
  loadTagGroups,
  missingTags,
  planIntentChange,
} from "@/features/tags";
import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";

/**
 * Creates the Intent group with every default intent the first time someone
 * picks one, so the other choices stay listed. Later picks only add a tag the
 * group does not hold yet.
 */
async function ensureIntentTag(
  group: string | null,
  members: ReadonlyArray<string>,
  tag: string,
): Promise<void> {
  const name = group ?? INTENT_GROUP;
  if (!group) await window.pond.query("tagGroups.create", { name });
  if (members.length > 0) {
    const lower = tag.toLowerCase();
    if (members.some((member) => member.toLowerCase() === lower)) return;
    await window.pond.query("tagGroups.addTags", { tags: [tag], group: name });
    return;
  }
  const seeded = intentSeed(tag);
  const existing = await window.pond.query("tags.list", {});
  for (const missing of missingTags(
    seeded,
    existing.map((row) => row.name),
  )) {
    await window.pond.query("tags.create", { name: missing });
  }
  await window.pond.query("tagGroups.addTags", { tags: seeded, group: name });
}

/**
 * Gives every Save the one intent, or none, through the bulk tag edits the
 * rest of the app uses. The tag goes on before it joins the group, because
 * the bulk edit is what registers a new tag.
 */
export async function setIntent(
  ids: ReadonlyArray<string>,
  next: string | null,
): Promise<void> {
  if (ids.length === 0) return;
  const { group, members } = intentSet(await loadTagGroups());
  const change = planIntentChange(members, next);
  const before = ids.flatMap((id) => {
    const save = pool.get(id);
    return save ? [save] : [];
  });
  pool.bulkUpsert(
    before.map((save): Save => ({
      ...save,
      tags: applyIntentChange(save.tags, change),
    })),
  );
  try {
    if (change.remove.length > 0) {
      await bulkMutation(ids, {
        kind: "tags",
        tags: change.remove,
        mode: "remove",
      });
    }
    if (change.add) {
      await bulkMutation(ids, {
        kind: "tags",
        tags: [change.add],
        mode: "add",
      });
      await ensureIntentTag(group, members, change.add);
    }
  } catch (error) {
    pool.bulkUpsert(before);
    notify({
      id: "intent-error",
      title: "Couldn't set the intent",
      description: errorCopy(error, "Try again."),
    });
  }
}
