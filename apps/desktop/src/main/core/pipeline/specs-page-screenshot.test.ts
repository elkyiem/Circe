import { EXTERNAL_SOURCE_IDS } from "@pond/schema/sources";
import { describe, expect, it } from "vitest";
import { planOps } from "./specs";

describe("Circé: capture_page", () => {
  it("runs for generic web saves after the media download and before finalize", () => {
    const ops = planOps("web", "https://example.com/page");
    expect(ops).toContain("capture_page");
    expect(ops.indexOf("capture_page")).toBeGreaterThan(
      ops.indexOf("fetch_blobs"),
    );
    expect(ops.indexOf("capture_page")).toBeLessThan(ops.indexOf("finalize"));
  });

  it("never runs for site-specific sources or local files", () => {
    for (const source of EXTERNAL_SOURCE_IDS) {
      expect(planOps(source, "https://example.com/post/1")).not.toContain(
        "capture_page",
      );
    }
    expect(planOps("local")).not.toContain("capture_page");
  });
});
