import type { ImageDownloadSettings, Save } from "@pond/schema/db";
import {
  isOriginalImageKind,
  isPageScreenshotThumbnailPath,
  isThumbnailKind,
  POSTER_KIND,
  VIDEO_KIND,
} from "@shared/save-file-names";

/** Circé: pages are shot at a common laptop width so every screenshot compares at one scale. */
export const SCREENSHOT_VIEWPORT = { width: 1440, height: 900 } as const;

/** Endless feeds would otherwise make images too tall to encode or browse. */
export const SCREENSHOT_MAX_HEIGHT = 12_000;

/** The card shows the top of the page at the shape of a laptop screen. */
const COVER_ASPECT = 10 / 16;

export type ScreenshotSkipReason =
  | "not_web"
  | "not_http"
  | "text_document"
  | "search"
  | "direct_file"
  | "profile"
  | "disabled";

/** Why a Save takes no page screenshot, or null when it should. */
export function pageScreenshotSkip(
  save: Pick<Save, "source" | "url" | "rawJson">,
  enabled: boolean,
): ScreenshotSkipReason | null {
  if (save.source !== "web") return "not_web";
  if (!isHttpUrl(save.url)) return "not_http";
  const capture = save.rawJson?.capture;
  /** The converted document is already the Save's article. */
  if (capture?.extras?.textDocument) return "text_document";
  /** A results page is volatile and bot-walled; the URL already keeps the query. */
  if (capture?.extras?.search) return "search";
  /** A profile has its own generated card. */
  if (capture?.extras?.profile) return "profile";
  if (
    (capture?.media ?? []).some(
      (media) => media.type === "file" && media.url === capture?.url,
    )
  ) {
    return "direct_file";
  }
  return enabled ? null : "disabled";
}

function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/** The capture height: at least one screen, at most the cap. */
export function screenshotHeight(pageHeight: number): number {
  if (!Number.isFinite(pageHeight)) return SCREENSHOT_VIEWPORT.height;
  return Math.min(
    SCREENSHOT_MAX_HEIGHT,
    Math.max(SCREENSHOT_VIEWPORT.height, Math.ceil(pageHeight)),
  );
}

export interface CropRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The region of the screenshot its card cover shows. */
export function coverCrop(size: { width: number; height: number }): CropRect {
  const width = Math.max(1, Math.round(size.width));
  return {
    left: 0,
    top: 0,
    width,
    height: Math.max(
      1,
      Math.min(Math.round(size.height), Math.round(width * COVER_ASPECT)),
    ),
  };
}

export type ScreenshotEncoding = Omit<
  ImageDownloadSettings,
  "splitPosts" | "splitMinMedia"
>;

/**
 * The image download settings as they apply to a screenshot: its format and encoding.
 * @remarks The resolution limit is meant for photos; it would shrink a tall page to a sliver, so the height cap stands in for it. "Same Format" has no source format here and keeps the screenshot as WebP.
 */
export function screenshotEncoding(
  prefs: ScreenshotEncoding,
): ScreenshotEncoding {
  return {
    maxLongEdge: null,
    maxFileSizeMb: prefs.maxFileSizeMb,
    format: prefs.format === "original" ? "webp" : prefs.format,
    quality: prefs.quality,
    progressive: prefs.progressive,
    lossless: prefs.lossless,
    preserveMetadata: false,
  };
}

export function exceedsSizeCap(
  bytes: number,
  maxFileSizeMb: number | null,
): boolean {
  return maxFileSizeMb !== null && bytes > maxFileSizeMb * 1024 * 1024;
}

/**
 * How the screenshot relates to the Save's cover.
 * - `cover`: the page has no preview image, so the screenshot becomes the cover.
 * - `restore`: a preview image arrived after an earlier screenshot took the cover; it gets it back.
 * - `keep`: the cover stays as it is.
 */
export type ScreenshotCoverPlan = "cover" | "restore" | "keep";

export function planScreenshotCover(
  files: ReadonlyArray<{ kind: string; path: string; custom?: boolean | null }>,
): ScreenshotCoverPlan {
  const preview = files.some(
    (file) =>
      isOriginalImageKind(file.kind) ||
      file.kind === POSTER_KIND ||
      file.kind === VIDEO_KIND,
  );
  const ours = files.some(
    (file) =>
      isThumbnailKind(file.kind) && isPageScreenshotThumbnailPath(file.path),
  );
  if (preview) return ours ? "restore" : "keep";
  /** A thumbnail you picked is never replaced. */
  const picked = files.some(
    (file) =>
      isThumbnailKind(file.kind) &&
      file.custom === true &&
      !isPageScreenshotThumbnailPath(file.path),
  );
  return picked ? "keep" : "cover";
}
