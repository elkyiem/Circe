import { expect, it } from "vitest";
import { noteLockIdleSeconds, noteLockUsed } from "./idle";

it("keeps locked Notes open while a visiting browser uses them on an idle host", () => {
  noteLockUsed(1_000_000);
  expect(noteLockIdleSeconds(3600, 1_060_000)).toBe(60);
  expect(noteLockIdleSeconds(3600, 9_000_000)).toBe(3600);
  expect(noteLockIdleSeconds(5, 1_060_000)).toBe(5);
});
