import { afterEach, expect, it } from "vitest";
import type { SaveFile } from "@/features/saves/types";
import { buildPondUrl, pondFileUrl } from "./url";

afterEach(() => {
  delete document.documentElement.dataset.runtime;
});

it("uses encoded browser media paths and preserves cache invalidation", () => {
  document.documentElement.dataset.runtime = "browser";
  const file: SaveFile = {
    kind: "image",
    path: "a b.png",
    sha256: "abcdef1234567890",
    size: 10,
  };
  expect(pondFileUrl("01ABC", "frames/slide #1 100%.png?raw=1")).toBe(
    "/web/media/01ABC/frames/slide%20%231%20100%25.png%3Fraw%3D1",
  );
  expect(buildPondUrl("01ABC", file)).toBe(
    "/web/media/01ABC/a%20b.png?v=abcdef123456",
  );
});
