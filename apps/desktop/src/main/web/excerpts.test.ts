import { expect, it } from "vitest";
import { bytesToBase64 } from "../../shared/web-serialization";
import { webExcerptMedia } from "./excerpts";

it("gives an Excerpt the exact bytes of a PDF region's picture", () => {
  const png = Uint8Array.from({ length: 256 }, (_, index) => index);
  expect(
    webExcerptMedia({ kind: "pdf-region", page: 2, png: bytesToBase64(png) }),
  ).toEqual({ kind: "pdf-region", page: 2, png });
});

it("leaves other files' input for the Excerpt query to check", () => {
  const span = { kind: "time-span", start: 1, end: 2 };
  expect(webExcerptMedia(span)).toBe(span);
  const forged = { kind: "pdf-region", png: { 0: 137 } };
  expect(webExcerptMedia(forged)).toBe(forged);
});
