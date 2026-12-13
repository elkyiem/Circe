import { IconFlag } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { setIntent } from "@/features/saves/lib/intent";
import { pool } from "@/features/saves/state/pool";
import {
  intentSet,
  NO_INTENT,
  selectionIntent,
  tagGroupsLoaded,
  tagGroupsSnapshot,
} from "@/features/tags";
import { glyph } from "./shared";

/** "Set Intent": one intent per Save, read from and written to the Intent tag group. */
export function buildIntentItem(
  ids: ReadonlyArray<string>,
  allTrashed: boolean,
): MenuItemSpec {
  const { members, choices } = intentSet(tagGroupsSnapshot());
  return {
    type: "submenu",
    label: "Set Intent",
    icon: glyph(IconFlag),
    hidden: allTrashed,
    keywords: "intent why purpose recreate analyze watch reference",
    items: [
      {
        type: "radio",
        /** One choice per Save, so picking it is the whole action. */
        closeOnClick: true,
        /** Before the groups load, no Save can be shown as having no intent. */
        value: tagGroupsLoaded()
          ? selectionIntent(
              ids.map((id) => pool.get(id)?.tags),
              members,
            )
          : null,
        onValueChange: (value) =>
          void setIntent(ids, value === NO_INTENT ? null : value),
        options: [
          ...choices.map((choice) => ({ value: choice, label: choice })),
          { value: NO_INTENT, label: "None" },
        ],
      },
    ],
  };
}
