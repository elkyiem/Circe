import { afterEach, expect, it } from "vitest";
import { page } from "vitest/browser";
import { libraryChrome } from "./library-chrome";

afterEach(async () => {
  delete document.documentElement.dataset.runtime;
  await page.viewport(1280, 800);
});

it("opens one narrow browser overlay at a time and retains desktop dual panes", async () => {
  if (!libraryChrome.getState().sidebarOpen) libraryChrome.toggleSidebar();
  libraryChrome.setDetailsOpen(true);
  document.documentElement.dataset.runtime = "browser";
  await page.viewport(600, 800);
  libraryChrome.toggleSidebar();
  expect(libraryChrome.getState().sidebarOpen).toBe(false);
  libraryChrome.toggleSidebar();
  expect(libraryChrome.getState()).toMatchObject({
    sidebarOpen: true,
    detailsOpen: false,
  });
  expect(localStorage.getItem("pond.details")).toBe("0");
  libraryChrome.setDetailsOpen(true);
  expect(libraryChrome.getState()).toMatchObject({
    sidebarOpen: false,
    detailsOpen: true,
  });
  expect(localStorage.getItem("pond.sidebar")).toBe("0");
  await page.viewport(1280, 800);
  libraryChrome.toggleSidebar();
  expect(libraryChrome.getState()).toMatchObject({
    sidebarOpen: true,
    detailsOpen: true,
  });
});
