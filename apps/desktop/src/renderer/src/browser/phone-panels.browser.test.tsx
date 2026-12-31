import { Window } from "@pond/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import "./styles.module.css";

let root: Root | undefined;

afterEach(async () => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  delete document.documentElement.dataset.runtime;
  await page.viewport(1280, 800);
});

it.each(["Left", "Right"] as const)(
  "keeps the open %s panel clickable at phone width",
  async (side) => {
    document.documentElement.dataset.runtime = "browser";
    await page.viewport(390, 844);
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const onClick = vi.fn<() => void>();
    const Side = Window[side];
    act(() =>
      root?.render(
        <Window.Root
          leftOpen={side === "Left"}
          rightOpen={side === "Right"}
          style={{ height: 600 }}
        >
          <Window.Panes>
            <Window.Center>Content</Window.Center>
            <Side aria-label="Panel">
              <Window.Body>
                <button
                  type="button"
                  style={{ marginTop: 200 }}
                  onClick={onClick}
                >
                  Tap me
                </button>
              </Window.Body>
            </Side>
          </Window.Panes>
        </Window.Root>,
      ),
    );
    await page.getByRole("button", { name: "Tap me" }).click({ timeout: 2000 });
    expect(onClick).toHaveBeenCalledOnce();
  },
);
