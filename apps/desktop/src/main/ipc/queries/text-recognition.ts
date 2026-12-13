import { extname } from "node:path";
import log from "electron-log/main.js";
import {
  APPLE_VISION_OCR_MODEL,
  TextRecognitionInputSchema,
} from "../../../shared/text-recognition";
import type { TextRecognitionResult } from "../../../shared/text-recognition";
import {
  createOcrHelper,
  OcrError,
  ocrDocumentText,
} from "../../core/ocr/ocr-helper";
import type { OcrHelper } from "../../core/ocr/ocr-helper";
import { hostOcrHelperPath } from "../../core/ocr/ocr-host";
import { libraryMediaMetadata } from "../../core/storage/library-media-storage";
import { resolvePickedSaveFilePath } from "../helpers";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

/**
 * Circé: "Text in Images" on a Mac reads the picture with Apple Vision here, before the
 * enrichment owner would load Florence. Everything runs on the host, so the browser client
 * gets the same text through the Save it already reads.
 */

/** ImageIO reads all of these; GIFs and BMPs stay with Florence like every other format. */
const IMAGE_EXTENSIONS = new Set([
  ".heic",
  ".heif",
  ".jpeg",
  ".jpg",
  ".png",
  ".tif",
  ".tiff",
  ".webp",
]);
/** A photo of a page is a few MB; anything this large is not one. */
const MAX_IMAGE_BYTES = 80 * 1024 * 1024;
/** A multi-page TIFF is a scan; a few pages are enough for one Save's text. */
const MAX_IMAGE_PAGES = 20;
const IMAGE_TIMEOUT_MS = 60_000;

const FILE_FAILURES = new Map<OcrError["code"], TextRecognitionResult>([
  ["unreadable", { ok: false, reason: "missing" }],
  ["unsupported", { ok: false, reason: "unsupported_media" }],
  ["aborted", { ok: false, reason: "aborted" }],
]);

interface TextRecognitionDeps {
  helper(): OcrHelper | null;
  resolvePickedSaveFilePath: typeof resolvePickedSaveFilePath;
  size(path: string): Promise<number>;
  signal(): AbortSignal;
}

const defaultDeps: TextRecognitionDeps = {
  helper() {
    const binary = hostOcrHelperPath();
    return binary ? createOcrHelper(binary) : null;
  },
  resolvePickedSaveFilePath,
  size: async (path) => (await libraryMediaMetadata(path)).originalSize,
  signal: () => new AbortController().signal,
};

export function createTextRecognitionQueries(
  deps: Partial<TextRecognitionDeps> = {},
) {
  const resolved = { ...defaultDeps, ...deps };
  return {
    "saves.recognizeText": query(
      TextRecognitionInputSchema,
      async ({ saveId, path }): Promise<TextRecognitionResult> => {
        const helper = resolved.helper();
        if (!helper) return { ok: false, reason: "unavailable" };
        const target = await resolved.resolvePickedSaveFilePath(
          saveId,
          (files) => files.findIndex((file) => file.path === path),
        );
        if (!target.ok) return { ok: false, reason: target.reason };
        if (!IMAGE_EXTENSIONS.has(extname(target.path).toLowerCase())) {
          return { ok: false, reason: "unsupported_media" };
        }
        try {
          if ((await resolved.size(target.path)) > MAX_IMAGE_BYTES) {
            return { ok: false, reason: "too_large" };
          }
          const document = await helper.recognize(target.path, {
            maxPages: MAX_IMAGE_PAGES,
            timeoutMs: IMAGE_TIMEOUT_MS,
            signal: resolved.signal(),
          });
          return {
            ok: true,
            text: ocrDocumentText(document),
            model: APPLE_VISION_OCR_MODEL,
          };
        } catch (error) {
          const known =
            error instanceof OcrError ? FILE_FAILURES.get(error.code) : null;
          if (known) return known;
          log.warn("[pond ipc] saves.recognizeText failed", { saveId, error });
          return { ok: false, reason: "failed" };
        }
      },
    ),
  } satisfies QueryHandlerMap;
}

export const textRecognitionQueries = createTextRecognitionQueries();
