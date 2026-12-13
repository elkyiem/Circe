import type { Prefs } from "@pond/schema";
import { DEFAULT_PREFS } from "@pond/schema/db";
import { expect, it } from "vitest";
import { followBrowserTabIcon } from "./tab-icon";

function withAppIcon(appIcon: string): Prefs {
  return { ...DEFAULT_PREFS, window: { ...DEFAULT_PREFS.window, appIcon } };
}

it("shows the chosen app icon color on the tab unless the Library has its own logo", () => {
  const shown: Array<string> = [];
  const listeners = new Set<(prefs: Prefs) => void>();
  const tab = followBrowserTabIcon({
    read: () => withAppIcon("grape"),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    icons: new Map([
      ["grape", "/grape.png"],
      ["mocha", "/mocha.png"],
    ]),
    fallback: "/aqua.png",
    show: (href) => shown.push(href),
  });
  for (const listener of listeners) listener(withAppIcon("mocha"));
  for (const listener of listeners) listener(withAppIcon("unknown"));
  tab.showLibraryLogo("data:logo");
  for (const listener of listeners) listener(withAppIcon("grape"));
  tab.showLibraryLogo(null);

  expect(shown).toEqual([
    "/grape.png",
    "/mocha.png",
    "/aqua.png",
    "data:logo",
    "data:logo",
    "/grape.png",
  ]);
});
