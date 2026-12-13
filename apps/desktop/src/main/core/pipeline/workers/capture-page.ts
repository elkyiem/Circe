import type { Save } from "@pond/schema/db";
import {
  PAGE_SCREENSHOT_KIND,
  pageScreenshotFilename,
  THUMBNAIL_KIND,
  thumbnailFilename,
} from "@shared/save-file-names";
import log from "electron-log/main.js";
import { bufferView } from "../../../lib/byte-view";
import type { TransferOptions } from "../../../lib/download-transfer";
import { processImage } from "../../../lib/image-process";
import { persistSave } from "../../persist-save";
import { getImageDownloadPrefs, getPrefs } from "../../prefs";
import {
  ensureSaveThumbnail,
  THUMBNAIL_REPLACE_KINDS,
} from "../../save-thumbnail";
import { TransientError } from "../extractors/errors";
import { QueueWorkerImageResultSchema } from "../worker-contract";
import { runQueueWorkerJob } from "../worker-host";
import type { WriteFileArgs } from "./apply";
import { readSave } from "./apply";
import { renderScreenshotCover, screenshotPage } from "./page-screenshot";
import type {
  PageScreenshot,
  PageScreenshotResult,
  RenderedCover,
} from "./page-screenshot";
import {
  exceedsSizeCap,
  pageScreenshotSkip,
  planScreenshotCover,
  screenshotEncoding,
} from "./page-screenshot-plan";
import type { ScreenshotEncoding } from "./page-screenshot-plan";

export interface CapturePageContext extends TransferOptions {
  signal: AbortSignal;
  leaseToken?: string;
  cancellationFence?: number;
}

export interface EncodedScreenshot {
  bytes: Buffer;
  filename: string;
  mimeType: string;
  width: number;
  height: number;
}

type CapturePageSave = Pick<Save, "source" | "url" | "rawJson" | "files">;

export interface CapturePageRuntime {
  readSave: (saveId: string) => Promise<CapturePageSave | null>;
  enabled: () => Promise<boolean>;
  screenshot: (
    url: string,
    ctx: CapturePageContext,
  ) => Promise<PageScreenshotResult>;
  encode: (
    shot: PageScreenshot,
    ctx: CapturePageContext,
  ) => Promise<EncodedScreenshot | null>;
  renderCover: (shot: PageScreenshot) => Promise<RenderedCover | null>;
  persist: (
    saveId: string,
    files: Array<WriteFileArgs>,
    replaceKinds: Array<string>,
  ) => Promise<void>;
  /** Gives the cover back to the page's preview image. */
  restoreThumbnail: (saveId: string) => Promise<void>;
}

/**
 * Circé: stores a full-page screenshot of a generic web save, and makes it the cover when the page has no preview image.
 * @remarks Page failures end quietly and the op is non-fatal, so a missing screenshot never fails the save.
 */
export async function runCapturePage(
  saveId: string,
  ctx: CapturePageContext,
  runtime: CapturePageRuntime = defaultRuntime(),
): Promise<void> {
  const save = await runtime.readSave(saveId);
  if (!save) return;
  const skip = pageScreenshotSkip(save, await runtime.enabled());
  if (skip) {
    log.debug("[pond pipeline:capture-page] skipped", { saveId, skip });
    return;
  }

  const result = await runtime.screenshot(save.url, ctx);
  if (!result.ok) {
    log.info("[pond pipeline:capture-page] no screenshot", {
      saveId,
      reason: result.reason,
    });
    /** A load that failed may work on the next attempt; an error page or login wall will not. */
    if (
      result.reason === "navigate_failed" ||
      result.reason === "capture_failed"
    ) {
      throw new TransientError(`capture_page: ${result.reason}`);
    }
    return;
  }

  ctx.signal.throwIfAborted();
  const encoded = await runtime.encode(result.shot, ctx);
  if (!encoded) {
    log.info("[pond pipeline:capture-page] screenshot over the size limit", {
      saveId,
    });
    return;
  }

  /** The archive and the media download can add files while the page loads. */
  const current = await runtime.readSave(saveId);
  if (!current) return;
  const plan = planScreenshotCover(current.files ?? []);
  const files: Array<WriteFileArgs> = [
    {
      kind: PAGE_SCREENSHOT_KIND,
      filename: encoded.filename,
      bytes: encoded.bytes,
      mimeType: encoded.mimeType,
      width: encoded.width,
      height: encoded.height,
      sourceUrl: save.url,
    },
  ];
  const replaceKinds: Array<string> = [PAGE_SCREENSHOT_KIND];
  if (plan === "cover") {
    const cover = await runtime.renderCover(result.shot);
    if (cover) {
      files.push({
        kind: THUMBNAIL_KIND,
        filename: thumbnailFilename(encoded.filename),
        bytes: cover.bytes,
        mimeType: "image/webp",
        width: cover.width,
        height: cover.height,
        /** Thumbnail repairs rebuild from the page's media; this cover is the screenshot's top, not a copy of a file. */
        custom: true,
      });
      replaceKinds.push(...THUMBNAIL_REPLACE_KINDS);
    }
  } else if (plan === "restore") {
    replaceKinds.push(...THUMBNAIL_REPLACE_KINDS);
  }
  ctx.signal.throwIfAborted();
  await runtime.persist(saveId, files, replaceKinds);
  if (plan === "restore") await runtime.restoreThumbnail(saveId);
  log.info("[pond pipeline:capture-page] stored", {
    saveId,
    width: encoded.width,
    height: encoded.height,
    bytes: encoded.bytes.byteLength,
    plan,
  });
}

function defaultRuntime(): CapturePageRuntime {
  return {
    readSave,
    enabled: async () => (await getPrefs()).storage.pageScreenshots,
    screenshot: screenshotPage,
    encode: encodeScreenshot,
    renderCover: renderScreenshotCover,
    persist: async (saveId, newFiles, replaceKinds) => {
      await persistSave(
        saveId,
        {},
        {
          actorReason: "pipeline:capture-page",
          newFiles,
          replaceFilesWithKind: replaceKinds,
        },
      );
    },
    restoreThumbnail: async (saveId) => {
      await ensureSaveThumbnail(saveId, await readSave(saveId));
    },
  };
}

/** Applies the image download format, then halves the size once when the file limit would refuse it. */
async function encodeScreenshot(
  shot: PageScreenshot,
  ctx: CapturePageContext,
): Promise<EncodedScreenshot | null> {
  const settings = screenshotEncoding(await getImageDownloadPrefs("web"));
  const full = await encodeWith(shot, settings, ctx);
  if (!exceedsSizeCap(full.bytes.byteLength, settings.maxFileSizeMb)) {
    return full;
  }
  const half = await encodeWith(
    shot,
    { ...settings, maxLongEdge: Math.ceil(shot.height / 2) },
    ctx,
  );
  return exceedsSizeCap(half.bytes.byteLength, settings.maxFileSizeMb)
    ? null
    : half;
}

async function encodeWith(
  shot: PageScreenshot,
  settings: ScreenshotEncoding,
  ctx: CapturePageContext,
): Promise<EncodedScreenshot> {
  const filename = pageScreenshotFilename(".png");
  const lease =
    ctx.leaseToken && ctx.cancellationFence !== undefined
      ? { leaseToken: ctx.leaseToken, cancellationFence: ctx.cancellationFence }
      : null;
  /** Encoding a 12,000 px page can take a while, so it runs in the queue worker like any image download. */
  const processed = lease
    ? QueueWorkerImageResultSchema.nullable().parse(
        await runQueueWorkerJob(
          {
            operation: "process_image",
            bytes: shot.png,
            filename,
            mimeType: "image/png",
            prefs: settings,
            ...lease,
          },
          { signal: ctx.signal },
        ),
      )
    : await processImage(shot.png, filename, "image/png", settings);
  if (!processed) {
    return {
      bytes: shot.png,
      filename,
      mimeType: "image/png",
      width: shot.width,
      height: shot.height,
    };
  }
  return {
    bytes: bufferView(processed.bytes),
    filename: processed.filename,
    mimeType: processed.mimeType,
    width: processed.width ?? shot.width,
    height: processed.height ?? shot.height,
  };
}
