import { OcrError } from "../ocr/ocr-helper";
import { PDF_TEXT_VERSION } from "./pdf-text";
import type { PdfTextResult, PdfTextStatus } from "./pdf-text";

/**
 * Circé: a scanned PDF has no text layer, so its words are recognised with Apple Vision
 * (`pond-ocr`) and stored in `save_document_text` like a text layer. Search, semantic search
 * and the agent then find it by its content.
 */

/** Bump when recognition changes, so recognised PDFs are read again and text-layer PDFs are not. */
export const OCR_TEXT_VERSION = 1;

/**
 * The stored version of a PDF read while recognition is available. It differs from the plain
 * text-layer version, so PDFs stored before recognition existed can be told apart.
 */
export function pdfOcrVersion(pdfVersion = PDF_TEXT_VERSION): number {
  return pdfVersion * 1000 + OCR_TEXT_VERSION;
}

/**
 * Below this many characters a page (spaces aside), a text layer is a scanner's stamp, a page
 * number or a watermark rather than the document's words. A typed page holds about 2,000.
 */
export const MIN_LAYER_CHARS_PER_PAGE = 40;

/**
 * Rows stored before recognition existed are read again only when they hold no text or less
 * than this, so a Library of ordinary PDFs is not read twice.
 */
export const REREAD_BELOW_CHARS = 200;

const MAX_PAGES = 500;

function visibleChars(text: string): number {
  return text.replaceAll(/\s+/g, "").length;
}

/** A text layer worth keeping as it is: enough characters for the document's page count. */
export function hasUsableTextLayer(layer: PdfTextResult): boolean {
  if (layer.status !== "ok" || !layer.text) return false;
  const pages = Math.min(Math.max(1, layer.pages ?? 1), MAX_PAGES);
  return visibleChars(layer.text) >= MIN_LAYER_CHARS_PER_PAGE * pages;
}

export interface RecognizedPdf {
  text: string;
  /** The searchable copy, when one was asked for and written. */
  copyPath: string | null;
  /** Removes the helper's scratch files. */
  cleanup(): Promise<void>;
}

export interface PdfOcrDeps {
  recognize(
    path: string,
    options: { pages: number | null; copy: boolean },
  ): Promise<RecognizedPdf>;
  /** The "Searchable PDF Copies" setting. */
  searchableCopies(): Promise<boolean>;
  /** Stores the copy as a file of the Save, in place of an older copy. */
  storeCopy(saveId: string, copyPath: string): Promise<void>;
  /** Removes a copy made from an earlier version of the file. */
  dropCopy(saveId: string): Promise<void>;
  warn?(message: string, error: Error): void;
}

export interface PdfOcrJob {
  saveId: string;
  /** Whether the Save already holds a searchable copy. */
  hasCopy: boolean;
}

export interface PdfOcrResult {
  status: PdfTextStatus;
  text?: string;
  error?: string;
}

/**
 * Keeps a usable text layer as it is; otherwise recognises the pages and keeps the longer of
 * the two texts. Locked and oversized files stay as the text layer reported them.
 * A failure with no text layer to fall back on throws, so the batch records a retryable failure.
 */
export async function readPdfWithOcr(
  job: PdfOcrJob,
  path: string,
  layer: PdfTextResult,
  deps: PdfOcrDeps,
): Promise<PdfOcrResult> {
  if (layer.status === "locked" || layer.status === "too-large") return layer;
  if (hasUsableTextLayer(layer)) {
    /** The file was replaced by one with its own text, so the old copy no longer matches it. */
    if (job.hasCopy) await deps.dropCopy(job.saveId);
    return layer;
  }
  const copy = await deps.searchableCopies();
  let recognized: RecognizedPdf;
  try {
    recognized = await deps.recognize(path, {
      pages: layer.pages ?? null,
      copy,
    });
  } catch (error) {
    /** Quitting or switching Libraries is not a failed attempt; the batch drops the file. */
    const stopped = error instanceof OcrError && error.code === "aborted";
    if (!stopped && layer.status === "ok" && layer.text) {
      return {
        status: "ok",
        text: layer.text,
        error: `Text recognition failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
    throw error;
  }
  try {
    const layerText = layer.status === "ok" ? (layer.text ?? "") : "";
    const text =
      visibleChars(recognized.text) > visibleChars(layerText)
        ? recognized.text
        : layerText;
    if (!text) return { status: "empty" };
    if (recognized.copyPath && recognized.text) {
      try {
        await deps.storeCopy(job.saveId, recognized.copyPath);
      } catch (error) {
        /** The text is what search needs; a copy that could not be stored is tried with the next version. */
        deps.warn?.(
          "[pond document text] searchable copy not stored",
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    }
    return { status: "ok", text };
  } finally {
    await recognized.cleanup();
  }
}
