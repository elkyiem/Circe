import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { isPredicate } from "@pond/schema/filters/types";
import type { Predicate } from "@pond/schema/filters/types";
import type { MenuItemSpec } from "@pond/ui";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_LOW,
  HISTORIC_TAG,
  HISTORY_PUSH_TAG,
  KEY_ENTER_COMMAND,
  PASTE_TAG,
} from "lexical";
import type { LexicalEditor } from "lexical";
import { useEffect, useRef } from "react";
import {
  setSearchDraft,
  updateLocalFilters,
  useFilterQuery,
} from "@/features/library";
import {
  extractTypedFilters,
  mergeTypedFilters,
  TYPED_FILTER_EXAMPLES,
} from "@/features/search/lib/typed-filters";

/** Circé: turns complete `type:video`-style tokens in the search box into filter chips. */

const TYPED_FILTER_TAG = "typed-filter";

interface Conversion {
  before: string;
  after: string;
  rowsBefore: Array<Predicate>;
  rowsAfter: Array<Predicate>;
}

function normalize(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function sameRows(a: ReadonlyArray<Predicate>, b: ReadonlyArray<Predicate>) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** The caret as an offset into the paragraph's text, or null without a collapsed caret. */
function $caretOffset(): number | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) return null;
  const { anchor } = selection;
  if (anchor.type !== "text") return null;
  let offset = 0;
  for (const node of $getRoot().getAllTextNodes()) {
    if (node.getKey() === anchor.key) return offset + anchor.offset;
    offset += node.getTextContentSize();
  }
  return null;
}

function $writeText(text: string, caret: number | null): void {
  const root = $getRoot();
  root.clear();
  const paragraph = $createParagraphNode();
  root.append(paragraph);
  if (!text) {
    paragraph.select();
    return;
  }
  const node = $createTextNode(text);
  paragraph.append(node);
  const at = caret ?? text.length;
  node.select(at, at);
}

/** Appends a filter key such as `type:` so the next word the user types completes it. */
function insertTypedKey(editor: LexicalEditor, example: string): void {
  const key = /^[a-z]+(?:>=|<=|:|>|<)/i.exec(example)?.[0] ?? example;
  editor.update(() => {
    const root = $getRoot();
    const text = root.getTextContent();
    root.selectEnd();
    const selection = $getSelection();
    if (!$isRangeSelection(selection)) return;
    selection.insertText(`${text && !/\s$/.test(text) ? " " : ""}${key}`);
  });
  editor.focus();
}

export function typedFilterMenuItem(editor: LexicalEditor): MenuItemSpec {
  return {
    type: "submenu",
    label: "Typed Filters",
    items: TYPED_FILTER_EXAMPLES.map((example) => ({
      label: example,
      onClick: () => insertTypedKey(editor, example),
    })),
  };
}

export function TypedFilterPlugin() {
  const [editor] = useLexicalComposerContext();
  const query = useFilterQuery();
  const rowsRef = useRef<Array<Predicate>>([]);
  const lastRef = useRef<Conversion | null>(null);

  useEffect(() => {
    rowsRef.current = query.rules.filter(isPredicate);
  }, [query]);

  useEffect(() => {
    /** Runs after every listener of the triggering update, so the bar's own draft sync cannot overwrite it. */
    const convert = (all: boolean, expected?: string) => {
      queueMicrotask(() => {
        if (editor.isComposing()) return;
        const [text, caret] = editor
          .getEditorState()
          .read(() => [$getRoot().getTextContent(), $caretOffset()] as const);
        if (expected !== undefined && text !== expected) return;
        const extraction = extractTypedFilters(text, { caret, all });
        if (!extraction) return;
        const rowsBefore = rowsRef.current;
        const rowsAfter = mergeTypedFilters(rowsBefore, extraction.predicates);
        editor.update(() => $writeText(extraction.text, extraction.caret), {
          discrete: true,
          tag: ["search-store-sync", TYPED_FILTER_TAG, HISTORY_PUSH_TAG],
        });
        const after = normalize(extraction.text);
        setSearchDraft(after);
        updateLocalFilters(rowsAfter);
        rowsRef.current = rowsAfter;
        lastRef.current = {
          before: normalize(text),
          after,
          rowsBefore,
          rowsAfter,
        };
      });
    };

    /** Undo brings the token text back, so it takes its chip away again; redo restores it. */
    const replay = (text: string) => {
      const last = lastRef.current;
      if (!last) return;
      const now = normalize(text);
      const rows = rowsRef.current;
      const next =
        now === last.before && sameRows(rows, last.rowsAfter)
          ? last.rowsBefore
          : now === last.after && sameRows(rows, last.rowsBefore)
            ? last.rowsAfter
            : null;
      if (!next) return;
      rowsRef.current = next;
      queueMicrotask(() => updateLocalFilters(next));
    };

    const unregisterUpdate = editor.registerUpdateListener(
      ({ editorState, prevEditorState, tags }) => {
        if (tags.has("search-store-sync") || tags.has(TYPED_FILTER_TAG)) {
          return;
        }
        const text = editorState.read(() => $getRoot().getTextContent());
        if (tags.has(HISTORIC_TAG)) {
          replay(text);
          return;
        }
        const previous = prevEditorState.read(() =>
          $getRoot().getTextContent(),
        );
        if (text === previous) return;
        convert(tags.has(PASTE_TAG) || text.length - previous.length > 1, text);
      },
    );
    const unregisterEnter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      () => {
        convert(true);
        return false;
      },
      COMMAND_PRIORITY_LOW,
    );
    return () => {
      unregisterUpdate();
      unregisterEnter();
    };
  }, [editor]);

  return null;
}
