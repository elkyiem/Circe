import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { PrefsSchema } from "@pond/schema";
import { PredicateSchema } from "@pond/schema/filters";
import type { Predicate } from "@pond/schema/filters/types";
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  REDO_COMMAND,
  UNDO_COMMAND,
} from "lexical";
import type { LexicalEditor } from "lexical";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  resetFilters,
  setSearchInput,
  useFilterQuery,
  useSearchInput,
} from "@/features/library";
import { bridge } from "@/shared/test/pond-bridge";
import { SearchComposer } from "./";
import { $writeSearchString } from "./lib/editor-state";

interface Harness {
  editor: LexicalEditor | null;
}

const harness: Harness = { editor: null };
function CaptureEditor() {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    harness.editor = editor;
    return () => {
      harness.editor = null;
    };
  }, [editor]);
  return null;
}

/** Typed filters convert in a microtask after the editor commits. */
function settle() {
  return Promise.resolve();
}

function searchText() {
  return document.querySelector("[data-library-search]")?.textContent?.trim();
}

const FilterState = z.object({ rules: z.array(PredicateSchema) });

function filterRules(): Array<Predicate> {
  return FilterState.parse(
    JSON.parse(
      document.querySelector("[data-filter-state]")?.textContent ?? "{}",
    ),
  ).rules;
}

/** Inserts text at the caret in one update, like paste or the E2E harness's `insertText`. */
async function insertText(text: string) {
  await act(async () => {
    harness.editor?.update(
      () => {
        const current = $getSelection();
        const selection = $isRangeSelection(current)
          ? current
          : $getRoot().selectEnd();
        selection.insertText(text);
      },
      { discrete: true },
    );
    await settle();
  });
}

/** One update per character, like real typing. */
async function typeKeys(text: string) {
  for (const character of text) await insertText(character);
}

function SearchState() {
  return (
    <>
      <output>{useSearchInput()}</output>
      <output data-filter-state>{JSON.stringify(useFilterQuery())}</output>
    </>
  );
}

describe("search editor synchronization", () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    bridge.use({
      query: { "settings.getPrefs": () => PrefsSchema.parse({}) },
    });
    resetFilters();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("updates a mounted editor from menu selections without stealing focus", async () => {
    await act(async () => {
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <button type="button">Filter</button>
          <SearchState />
        </>,
      );
    });
    const trigger = host.querySelector<HTMLButtonElement>(
      "button:last-of-type",
    );
    trigger?.focus();
    await act(async () => {
      setSearchInput(
        [{ field: "type", operator: "in", value: ["image", "video"] }],
        "design",
        "type:image,video design",
      );
    });
    expect(
      host.querySelector("[data-library-search]")?.textContent?.trim(),
    ).toBe("type:image,video design");
    expect(host.querySelector("output")?.textContent).toBe(
      "type:image,video design",
    );
    expect(document.activeElement).toBe(trigger);

    await act(async () => setSearchInput([], "design", "design"));
    expect(
      host.querySelector("[data-library-search]")?.textContent?.trim(),
    ).toBe("design");
    expect(host.querySelector("output")?.textContent).toBe("design");
  });

  it("clears the existing editor when filters are reset outside search", async () => {
    setSearchInput(
      [{ field: "tags", operator: "some", value: ["design"] }],
      "",
      "tag:design",
    );
    await act(async () =>
      root.render(
        <SearchComposer>
          <CaptureEditor />
        </SearchComposer>,
      ),
    );
    expect(
      host.querySelector("[data-library-search]")?.textContent?.trim(),
    ).toBe("tag:design");
    await act(async () => resetFilters());
    expect(
      host.querySelector("[data-library-search]")?.textContent?.trim(),
    ).toBe("");
  });

  it("keeps Enter as keyword search without turning words into filters", async () => {
    const rule = {
      field: "source" as const,
      operator: "eq" as const,
      value: "youtube.com",
    };
    setSearchInput([rule], "videos from last week", "videos from last week");
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    const input = host.querySelector<HTMLElement>("[data-library-search]");
    await act(async () =>
      input?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      ),
    );
    expect(input?.textContent?.trim()).toBe("videos from last week");
    expect(host.querySelector("output")?.textContent).toBe(
      "videos from last week",
    );
    expect(
      JSON.parse(host.querySelector("[data-filter-state]")?.textContent ?? "{}")
        .rules,
    ).toEqual([rule]);
  });

  it("keeps toolbar filters while typing and clearing keyword search", async () => {
    const rule = {
      field: "source" as const,
      operator: "eq" as const,
      value: "youtube.com",
    };
    setSearchInput([rule], "", "");
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    const input = host.querySelector<HTMLElement>("[data-library-search]");
    expect(input?.textContent?.trim()).toBe("");
    await act(async () =>
      harness.editor?.update(() => $writeSearchString("cats")),
    );
    expect(input?.textContent?.trim()).toBe("cats");
    expect(
      JSON.parse(host.querySelector("[data-filter-state]")?.textContent ?? "{}")
        .rules,
    ).toEqual([rule]);
    await act(async () => harness.editor?.update(() => $writeSearchString("")));
    expect(input?.textContent?.trim()).toBe("");
    expect(
      JSON.parse(host.querySelector("[data-filter-state]")?.textContent ?? "{}")
        .rules,
    ).toEqual([rule]);
  });

  it("keeps keyword prefixes and unfinished tokens as keywords", async () => {
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    await act(async () =>
      harness.editor?.update(() => $writeSearchString("title:harbour")),
    );
    expect(searchText()).toBe("title:harbour");
    expect(filterRules()).toEqual([]);
    await act(async () => harness.editor?.update(() => $writeSearchString("")));
    await typeKeys("type:video");
    expect(searchText()).toBe("type:video");
    expect(host.querySelector("output")?.textContent).toBe("type:video");
    expect(filterRules()).toEqual([]);
  });

  it("turns a finished typed filter into a chip and keeps the rest as keywords", async () => {
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    await typeKeys("type:video ");
    expect(searchText()).toBe("");
    expect(filterRules()).toEqual([
      { field: "type", operator: "eq", value: "video" },
    ]);
    await typeKeys("harbour");
    expect(searchText()).toBe("harbour");
    expect(host.querySelector("output")?.textContent).toBe("harbour");
  });

  it("converts inserted text at once and leaves quoted and invalid tokens", async () => {
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    await insertText(
      'type:video color:blue saved:past-month type:banana "type:image" harbour',
    );
    expect(searchText()).toBe('type:banana "type:image" harbour');
    expect(host.querySelector("output")?.textContent).toBe(
      'type:banana "type:image" harbour',
    );
    expect(filterRules()).toEqual([
      { field: "type", operator: "eq", value: "video" },
      { field: "color", operator: "near", value: "#2b76e7" },
      { field: "savedAt", operator: "gte", value: "-P1M" },
    ]);
  });

  it("adds a typed choice to the chip the Filter menu made", async () => {
    setSearchInput([{ field: "type", operator: "eq", value: "image" }], "", "");
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    await insertText("type:video");
    expect(searchText()).toBe("");
    expect(filterRules()).toEqual([
      { field: "type", operator: "in", value: ["image", "video"] },
    ]);
  });

  it("converts the last token on Enter", async () => {
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    await typeKeys("harbour rating>=4");
    expect(filterRules()).toEqual([]);
    const input = host.querySelector<HTMLElement>("[data-library-search]");
    await act(async () => {
      input?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      await settle();
    });
    expect(searchText()).toBe("harbour");
    expect(filterRules()).toEqual([
      { field: "rating", operator: "gte", value: 4 },
    ]);
  });

  it("undo brings the token back and takes its chip away", async () => {
    await act(async () =>
      root.render(
        <>
          <SearchComposer>
            <CaptureEditor />
          </SearchComposer>
          <SearchState />
        </>,
      ),
    );
    await insertText("type:video harbour");
    expect(searchText()).toBe("harbour");
    expect(filterRules()).toHaveLength(1);
    await act(async () => {
      harness.editor?.dispatchCommand(UNDO_COMMAND, undefined);
      await settle();
    });
    expect(searchText()).toBe("type:video harbour");
    expect(filterRules()).toEqual([]);
    await act(async () => {
      harness.editor?.dispatchCommand(REDO_COMMAND, undefined);
      await settle();
    });
    expect(searchText()).toBe("harbour");
    expect(filterRules()).toEqual([
      { field: "type", operator: "eq", value: "video" },
    ]);
  });
});
