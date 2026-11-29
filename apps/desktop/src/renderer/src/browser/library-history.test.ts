import { expect, it } from "vitest";
import { legacyLibraryHref } from "./library-history";

const at = (pathname: string, search = "", hash = "") => ({
  pathname,
  search,
  hash,
});

it.each([
  ["?folder=f1", "/folders/f1"],
  ["?tag=red%20cats", "/tags/red%20cats"],
  ["?scope=inbox", "/inbox"],
  ["?scope=inbox-snoozed", "/inbox/snoozed"],
  ["?scope=random", "/random"],
  ["?scope=uncategorized", "/uncategorized"],
  ["?post=x%2F1&postTitle=Thread", "/split-posts/x%2F1"],
])("moves the old %s Library scope to its own route", (search, expected) => {
  expect(legacyLibraryHref(at("/", search))).toBe(expected);
});

it("keeps unrelated search state and the hash", () => {
  expect(legacyLibraryHref(at("/", "?folder=f1&q=cats", "#top"))).toBe(
    "/folders/f1?q=cats#top",
  );
});

it("drops the old scope from a Save URL but keeps the Save", () => {
  expect(legacyLibraryHref(at("/save/abc", "?folder=f1"))).toBe("/save/abc");
});

it("opens All for an unreadable old scope instead of guessing", () => {
  expect(legacyLibraryHref(at("/", "?scope=unknown"))).toBe("/");
});

it("leaves current URLs alone", () => {
  expect(legacyLibraryHref(at("/folders/f1"))).toBeNull();
  expect(legacyLibraryHref(at("/", "?q=cats"))).toBeNull();
  expect(legacyLibraryHref(at("/trash", "?folder=f1"))).toBeNull();
});
