import type { Save, SaveFile } from "@pond/schema/db";
import { describe, expect, it } from "vitest";
import { TransientError } from "../extractors/errors";
import type { WriteFileArgs } from "./apply";
import { runCapturePage } from "./capture-page";
import type { CapturePageRuntime } from "./capture-page";
import type { PageScreenshotResult } from "./page-screenshot";

const PAGE_URL = "https://studio.example/work";
const ctx = { signal: new AbortController().signal };

function file(kind: string, path: string, custom?: boolean): SaveFile {
  const entry: SaveFile = { kind, path, sha256: path, size: 4 };
  if (custom) entry.custom = true;
  return entry;
}

function setup(
  opts: {
    enabled?: boolean;
    files?: Array<SaveFile>;
    source?: Save["source"];
    result?: PageScreenshotResult;
    encoded?: boolean;
  } = {},
) {
  const save: Pick<Save, "source" | "url" | "rawJson" | "files"> = {
    source: opts.source ?? "web",
    url: PAGE_URL,
    rawJson: null,
    files: opts.files ?? [],
  };
  const persisted: Array<{
    files: Array<WriteFileArgs>;
    replace: Array<string>;
  }> = [];
  const calls = { screenshots: 0, persisted, restored: 0 };
  const runtime: CapturePageRuntime = {
    readSave: async () => save,
    enabled: async () => opts.enabled ?? true,
    screenshot: async () => {
      calls.screenshots += 1;
      return (
        opts.result ?? {
          ok: true,
          shot: { png: Buffer.from("png"), width: 1440, height: 5000 },
        }
      );
    },
    encode: async (shot) =>
      opts.encoded === false
        ? null
        : {
            bytes: Buffer.from("webp"),
            filename: "page-screenshot.webp",
            mimeType: "image/webp",
            width: shot.width,
            height: shot.height,
          },
    renderCover: async () => ({
      bytes: Buffer.from("cover"),
      width: 1024,
      height: 640,
    }),
    persist: async (_saveId, files, replace) => {
      calls.persisted.push({ files, replace });
    },
    restoreThumbnail: async () => {
      calls.restored += 1;
    },
  };
  return { runtime, calls };
}

describe("capture_page", () => {
  it("stores the full page as its own file and makes it the cover of a page without a preview image", async () => {
    const { runtime, calls } = setup({
      files: [file("thumbnail", "thumbnail.png")],
    });
    await runCapturePage("s1", ctx, runtime);
    expect(calls.persisted).toHaveLength(1);
    const [write] = calls.persisted;
    expect(write?.files.map((entry) => [entry.kind, entry.filename])).toEqual([
      ["page_screenshot", "page-screenshot.webp"],
      ["thumbnail", "page-screenshot.webp_thumbnail.webp"],
    ]);
    expect(write?.files[0]).toMatchObject({ width: 1440, height: 5000 });
    expect(write?.files[1]?.custom).toBe(true);
    expect(write?.replace).toEqual([
      "page_screenshot",
      "thumbnail",
      "thumbnail_dark",
    ]);
    expect(calls.restored).toBe(0);
  });

  it("keeps the preview image as the cover and adds the screenshot beside it", async () => {
    const { runtime, calls } = setup({
      files: [
        file("image", "media-1.jpg"),
        file("thumbnail", "media-1.jpg_thumbnail.webp"),
      ],
    });
    await runCapturePage("s1", ctx, runtime);
    expect(calls.persisted[0]?.files.map((entry) => entry.kind)).toEqual([
      "page_screenshot",
    ]);
    expect(calls.persisted[0]?.replace).toEqual(["page_screenshot"]);
  });

  it("gives the cover back when a refresh finds a preview image", async () => {
    const { runtime, calls } = setup({
      files: [
        file("image", "media-1.jpg"),
        file("thumbnail", "page-screenshot.webp_thumbnail.webp", true),
      ],
    });
    await runCapturePage("s1", ctx, runtime);
    expect(calls.persisted[0]?.replace).toEqual([
      "page_screenshot",
      "thumbnail",
      "thumbnail_dark",
    ]);
    expect(calls.restored).toBe(1);
  });

  it("does nothing while the setting is off", async () => {
    const { runtime, calls } = setup({ enabled: false });
    await runCapturePage("s1", ctx, runtime);
    expect(calls.screenshots).toBe(0);
    expect(calls.persisted).toEqual([]);
  });

  it("leaves site-specific sources alone", async () => {
    const { runtime, calls } = setup({ source: "dribbble" });
    await runCapturePage("s1", ctx, runtime);
    expect(calls.screenshots).toBe(0);
  });

  it("ends quietly on an error page and retries a load that failed", async () => {
    const walled = setup({ result: { ok: false, reason: "http_error" } });
    await expect(
      runCapturePage("s1", ctx, walled.runtime),
    ).resolves.toBeUndefined();
    expect(walled.calls.persisted).toEqual([]);

    const failed = setup({ result: { ok: false, reason: "navigate_failed" } });
    await expect(
      runCapturePage("s1", ctx, failed.runtime),
    ).rejects.toBeInstanceOf(TransientError);
  });

  it("stores nothing when the screenshot cannot fit the file size limit", async () => {
    const { runtime, calls } = setup({ encoded: false });
    await runCapturePage("s1", ctx, runtime);
    expect(calls.persisted).toEqual([]);
  });
});
