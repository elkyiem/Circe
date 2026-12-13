import { describe, expect, it } from "vitest";
import {
  inferKindFromFilename,
  isPageScreenshotThumbnailPath,
  isThumbnailFilename,
  pageScreenshotFilename,
  pickCardFile,
  thumbnailFilename,
} from "./save-file-names";

describe("Circé: page screenshot files", () => {
  it("names the screenshot and its cover apart from the page's media", () => {
    const name = pageScreenshotFilename(".webp");
    expect(name).toBe("page-screenshot.webp");
    expect(inferKindFromFilename(name)).toBe("page_screenshot");
    expect(inferKindFromFilename(thumbnailFilename(name))).toBe("thumbnail");
    expect(isThumbnailFilename(thumbnailFilename(name))).toBe(true);
  });

  it("tells the screenshot's cover from a preview image's", () => {
    expect(
      isPageScreenshotThumbnailPath("page-screenshot.webp_thumbnail.webp"),
    ).toBe(true);
    expect(isPageScreenshotThumbnailPath("media-1.jpg_thumbnail.webp")).toBe(
      false,
    );
    expect(isPageScreenshotThumbnailPath("page-screenshot.webp")).toBe(false);
  });

  it("shows the screenshot's cover on the card", () => {
    expect(
      pickCardFile([
        { kind: "thumbnail", path: "thumbnail.png" },
        { kind: "page_screenshot", path: "page-screenshot.webp" },
        { kind: "thumbnail", path: "page-screenshot.webp_thumbnail.webp" },
      ])?.path,
    ).toBe("page-screenshot.webp_thumbnail.webp");
  });
});
