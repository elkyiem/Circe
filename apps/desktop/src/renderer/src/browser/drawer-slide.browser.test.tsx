import { Window } from "@pond/ui";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { libraryChrome } from "@/features/library/state/library-chrome";
import { slideDrawersAtClick } from "./drawer-slide";
import "./styles.module.css";

const WIDTH = 352;
let root: Root | undefined;
let stop: (() => void) | undefined;

/** The columns follow `open` later than the click, as they do while the grid re-packs. */
function render(open: boolean, instant = false) {
  act(() =>
    root?.render(
      <Window.Root
        leftOpen={open}
        instant={instant}
        style={{ width: 1200, height: 600 }}
      >
        <Window.Panes>
          <Window.Left aria-label="Sidebar">Folders</Window.Left>
          <Window.Center>
            <div data-library-grid-viewport="">Cards</div>
          </Window.Center>
        </Window.Panes>
      </Window.Root>,
    ),
  );
}

const left = (slot: string) =>
  document.querySelector(`[data-slot="${slot}"]`)?.getBoundingClientRect()
    .left ?? Number.NaN;

const settled = () =>
  Promise.all(document.getAnimations().map(({ finished }) => finished));

beforeEach(() => {
  if (!libraryChrome.getState().sidebarOpen) libraryChrome.toggleSidebar();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  render(true);
  stop = slideDrawersAtClick();
});

afterEach(() => {
  stop?.();
  act(() => root?.unmount());
  document.body.replaceChildren();
});

it("slides the sidebar before the columns change, then hands over without a jump", async () => {
  const start = left("center");
  libraryChrome.toggleSidebar();
  await vi.waitFor(() => expect(left("center")).toBeCloseTo(start - WIDTH, 0));

  render(false);
  await settled();
  expect(left("center")).toBeCloseTo(start - WIDTH, 0);
  expect(document.getAnimations()).toHaveLength(0);
  expect(document.querySelector("[data-drawer-slide]")).toBeNull();
});

it("returns when the sidebar is toggled back before the columns change", async () => {
  const start = left("center");
  libraryChrome.toggleSidebar();
  await vi.waitFor(() => expect(left("center")).toBeLessThan(start));
  libraryChrome.toggleSidebar();
  await vi.waitFor(() => expect(left("center")).toBeCloseTo(start, 0));
});

it("lets go when a new page snaps the columns", async () => {
  const start = left("center");
  libraryChrome.toggleSidebar();
  await vi.waitFor(() => expect(left("center")).toBeLessThan(start));
  render(true, true);
  await vi.waitFor(() => expect(left("center")).toBeCloseTo(start, 0));
});
