import type { Save } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import type { StoredRawJsonInput } from "@pond/schema/raw-schema";
import { describe, expect, it } from "vitest";
import {
  coverCrop,
  exceedsSizeCap,
  pageScreenshotSkip,
  planScreenshotCover,
  SCREENSHOT_MAX_HEIGHT,
  SCREENSHOT_VIEWPORT,
  screenshotEncoding,
  screenshotHeight,
} from "./page-screenshot-plan";

const PAGE_URL = "https://studio.example/work";

function save(
  source: Save["source"],
  capture?: StoredRawJsonInput["capture"],
  url = PAGE_URL,
): Pick<Save, "source" | "url" | "rawJson"> {
  return {
    source,
    url,
    rawJson: capture
      ? storedAsRawJson({
          capture: { id: url, source, url, media: [], ...capture },
        })
      : null,
  };
}

describe("pageScreenshotSkip", () => {
  it("shoots a generic web page while the setting is on", () => {
    expect(pageScreenshotSkip(save("web"), true)).toBeNull();
    expect(pageScreenshotSkip(save("web", { title: "Work" }), true)).toBeNull();
  });

  it("leaves every site-specific source to its own extractor", () => {
    for (const source of ["twitter", "dribbble", "behance", "arena"] as const) {
      expect(pageScreenshotSkip(save(source), true)).toBe("not_web");
    }
  });

  it("skips pages that are not a page to look at", () => {
    expect(
      pageScreenshotSkip(save("web", { extras: { textDocument: true } }), true),
    ).toBe("text_document");
    expect(
      pageScreenshotSkip(
        save("web", { extras: { search: { engine: "Google", query: "q" } } }),
        true,
      ),
    ).toBe("search");
    expect(
      pageScreenshotSkip(
        save("web", { extras: { profile: { followers: 3 } } }),
        true,
      ),
    ).toBe("profile");
    expect(
      pageScreenshotSkip(
        save("web", {
          media: [{ type: "file", url: PAGE_URL, filename: "deck.pdf" }],
        }),
        true,
      ),
    ).toBe("direct_file");
    expect(
      pageScreenshotSkip(save("web", undefined, "file:///tmp/a.html"), true),
    ).toBe("not_http");
  });

  it("takes nothing while the setting is off", () => {
    expect(pageScreenshotSkip(save("web"), false)).toBe("disabled");
  });
});

describe("screenshotHeight", () => {
  it("keeps a long page whole up to the cap", () => {
    expect(screenshotHeight(4321.2)).toBe(4322);
    expect(screenshotHeight(50_000)).toBe(SCREENSHOT_MAX_HEIGHT);
  });

  it("never captures less than one screen", () => {
    expect(screenshotHeight(200)).toBe(SCREENSHOT_VIEWPORT.height);
    expect(screenshotHeight(Number.NaN)).toBe(SCREENSHOT_VIEWPORT.height);
  });
});

describe("coverCrop", () => {
  it("takes the top of the page at a 16:10 shape", () => {
    expect(coverCrop({ width: 1440, height: 9000 })).toEqual({
      left: 0,
      top: 0,
      width: 1440,
      height: 900,
    });
  });

  it("keeps a short page whole", () => {
    expect(coverCrop({ width: 1440, height: 600 }).height).toBe(600);
  });
});

describe("screenshotEncoding", () => {
  const prefs = {
    maxLongEdge: 2048,
    maxFileSizeMb: 10,
    format: "original" as const,
    quality: 80,
    progressive: false,
    lossless: false,
    preserveMetadata: true,
  };

  it("never shrinks the page to the photo resolution limit", () => {
    expect(screenshotEncoding(prefs).maxLongEdge).toBeNull();
  });

  it("follows the chosen format, and stores Same Format as WebP", () => {
    expect(screenshotEncoding(prefs).format).toBe("webp");
    expect(
      screenshotEncoding({ ...prefs, format: "avif", quality: 60 }),
    ).toMatchObject({
      format: "avif",
      quality: 60,
      maxFileSizeMb: 10,
      preserveMetadata: false,
    });
  });
});

describe("exceedsSizeCap", () => {
  it("compares against the file size limit in MB", () => {
    expect(exceedsSizeCap(10 * 1024 * 1024, 10)).toBe(false);
    expect(exceedsSizeCap(10 * 1024 * 1024 + 1, 10)).toBe(true);
    expect(exceedsSizeCap(500 * 1024 * 1024, null)).toBe(false);
  });
});

describe("planScreenshotCover", () => {
  const archive = { kind: "archive", path: "archive.warc.gz" };
  const textCard = { kind: "thumbnail", path: "thumbnail.png" };
  const ours = {
    kind: "thumbnail",
    path: "page-screenshot.webp_thumbnail.webp",
    custom: true,
  };

  it("covers a page that has no preview image", () => {
    expect(planScreenshotCover([])).toBe("cover");
    expect(planScreenshotCover([archive, textCard])).toBe("cover");
    expect(planScreenshotCover([archive, ours])).toBe("cover");
  });

  it("keeps the preview image as the cover", () => {
    const preview = { kind: "image", path: "media-1.jpg" };
    const previewThumb = {
      kind: "thumbnail",
      path: "media-1.jpg_thumbnail.webp",
    };
    expect(planScreenshotCover([preview, previewThumb, archive])).toBe("keep");
  });

  it("hands the cover back once a preview image arrives", () => {
    expect(
      planScreenshotCover([{ kind: "image", path: "media-1.jpg" }, ours]),
    ).toBe("restore");
  });

  it("never replaces a thumbnail you picked", () => {
    expect(
      planScreenshotCover([
        { kind: "thumbnail", path: "mine.webp", custom: true },
      ]),
    ).toBe("keep");
  });
});
