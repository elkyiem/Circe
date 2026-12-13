import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { setPriority } from "node:os";
import { join } from "node:path";
import { z } from "zod";

/**
 * Circé: `pond-ocr` (apps/desktop/ocr/main.swift) reads scanned PDFs and photos with Apple
 * Vision. It runs as a child process, one file per call, so recognition never holds the main
 * thread, and the caller's timeout ends a stuck call.
 */

const OCR_HELPER = "pond-ocr";
const OCR_PROTOCOL_VERSION = 1;
/** Same page cap as a PDF's text layer. */
export const OCR_MAX_PAGES = 500;
/** Same character cap as a PDF's text layer; the helper stops recognising once it has this much. */
export const OCR_MAX_CHARS = 100_000;
/** Accurate recognition takes about a second a page on Apple silicon; this leaves room for slow Macs. */
const BASE_TIMEOUT_MS = 30_000;
const PAGE_TIMEOUT_MS = 10_000;
/** 500 pages of lines with boxes stay well under this; more means the helper misbehaved. */
const MAX_STDOUT_BYTES = 64 * 1024 * 1024;
/** Below normal, so recognition yields to whatever the user starts. */
const HELPER_NICENESS = 10;

const LineSchema = z.object({
  text: z.string(),
  /** Top-left origin, normalized to the page: [x, y, width, height]. */
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  confidence: z.number(),
});

const PageSchema = z.object({
  index: z.number().int().min(0),
  width: z.number().int().min(0),
  height: z.number().int().min(0),
  text: z.string(),
  lines: z.array(LineSchema),
});

const OkReplySchema = z.object({
  version: z.literal(OCR_PROTOCOL_VERSION),
  ok: z.literal(true),
  kind: z.enum(["pdf", "image"]),
  pageCount: z.number().int().min(0),
  pages: z.array(PageSchema),
});

const ErrorReplySchema = z.object({
  version: z.number(),
  ok: z.literal(false),
  error: z.string(),
  message: z.string().optional(),
});

export type OcrDocument = z.infer<typeof OkReplySchema>;

export type OcrErrorCode =
  | "locked"
  | "unreadable"
  | "unsupported"
  | "usage"
  | "failed"
  | "timeout"
  | "aborted"
  | "protocol";

/** The failures the helper names itself; anything else it reports is a plain failure. */
const HELPER_ERRORS: ReadonlyArray<OcrErrorCode> = [
  "locked",
  "unreadable",
  "unsupported",
  "usage",
  "failed",
];

function helperError(value: string): OcrErrorCode {
  return HELPER_ERRORS.find((code) => code === value) ?? "failed";
}

export class OcrError extends Error {
  readonly code: OcrErrorCode;

  constructor(code: OcrErrorCode, message: string) {
    super(message);
    this.name = "OcrError";
    this.code = code;
  }
}

/** Parses the helper's one JSON line; anything else, or another protocol version, is a protocol error. */
export function parseOcrReply(
  stdout: string,
  exitCode: number | null,
): OcrDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout);
  } catch {
    throw new OcrError(
      "protocol",
      `Text recognition gave no answer (exit ${exitCode ?? "signal"}).`,
    );
  }
  const ok = OkReplySchema.safeParse(raw);
  if (ok.success) return ok.data;
  const failed = ErrorReplySchema.safeParse(raw);
  if (failed.success) {
    throw new OcrError(
      helperError(failed.data.error),
      failed.data.message ?? "Text recognition failed.",
    );
  }
  throw new OcrError(
    "protocol",
    "Text recognition answered in an unknown format.",
  );
}

/** The recognised text of every page, pages apart like a PDF's text layer, capped like it. */
export function ocrDocumentText(
  document: OcrDocument,
  maxChars = OCR_MAX_CHARS,
): string {
  return document.pages
    .map((page) => page.text.trim())
    .filter(Boolean)
    .join("\n\n")
    .slice(0, maxChars)
    .trim();
}

/** Room for every page the helper may read, from a page count the caller already knows. */
export function ocrTimeoutMs(pages: number | null): number {
  const count = Math.min(Math.max(1, pages ?? OCR_MAX_PAGES), OCR_MAX_PAGES);
  return BASE_TIMEOUT_MS + count * PAGE_TIMEOUT_MS;
}

export interface OcrHelperLocation {
  platform: NodeJS.Platform;
  isPackaged: boolean;
  resourcesPath: string;
  appPath: string;
  cwd: string;
  exists?: (path: string) => boolean;
}

/**
 * Same places as the other helpers: Contents/Resources/bin when packaged, else the checkout's
 * resources/bin, which is also where the Circé host app (running this repo's build) looks.
 */
export function ocrHelperPath(location: OcrHelperLocation): string | null {
  if (location.platform !== "darwin") return null;
  const exists = location.exists ?? existsSync;
  const candidates = location.isPackaged
    ? [join(location.resourcesPath, "bin", OCR_HELPER)]
    : [
        join(location.appPath, "resources", "bin", OCR_HELPER),
        join(location.cwd, "resources", "bin", OCR_HELPER),
        join(location.cwd, "apps", "desktop", "resources", "bin", OCR_HELPER),
      ];
  return candidates.find((path) => exists(path)) ?? null;
}

export interface OcrCallOptions {
  maxPages?: number;
  /** For the timeout; the page count of a PDF when known. */
  pages?: number | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface OcrHelper {
  /** Recognises the text of a PDF or image. */
  recognize(
    path: string,
    options?: OcrCallOptions & { maxChars?: number },
  ): Promise<OcrDocument>;
  /** Recognises a PDF and writes a copy with the text laid invisibly over each page. */
  searchable(
    input: string,
    output: string,
    options?: OcrCallOptions,
  ): Promise<OcrDocument>;
}

function limits(options: OcrCallOptions): Array<string> {
  return [
    "--max-pages",
    String(Math.min(options.maxPages ?? OCR_MAX_PAGES, OCR_MAX_PAGES)),
  ];
}

export function createOcrHelper(binary: string): OcrHelper {
  const run = (args: Array<string>, options: OcrCallOptions) =>
    new Promise<OcrDocument>((resolve, reject) => {
      const { signal } = options;
      if (signal?.aborted) {
        reject(new OcrError("aborted", "Text recognition was stopped."));
        return;
      }
      const child = spawn(binary, args, {
        stdio: ["ignore", "pipe", "ignore"],
      });
      let stdout = "";
      let size = 0;
      let ending: OcrError | null = null;
      const stop = (error: OcrError) => {
        ending ??= error;
        child.kill("SIGKILL");
      };
      const timer = setTimeout(
        () => stop(new OcrError("timeout", "Text recognition took too long.")),
        options.timeoutMs ?? ocrTimeoutMs(options.pages ?? null),
      );
      const onAbort = () =>
        stop(new OcrError("aborted", "Text recognition was stopped."));
      signal?.addEventListener("abort", onAbort, { once: true });
      if (child.pid !== undefined) {
        try {
          setPriority(child.pid, HELPER_NICENESS);
        } catch {
          /** The helper may already have exited; its answer still arrives on close. */
        }
      }
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        size += chunk.length;
        if (size > MAX_STDOUT_BYTES) {
          stop(new OcrError("protocol", "Text recognition answered too much."));
          return;
        }
        stdout += chunk;
      });
      const finish = (settle: () => void) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        settle();
      };
      child.on("error", (error) =>
        finish(() => reject(new OcrError("failed", error.message))),
      );
      child.on("close", (code) =>
        finish(() => {
          if (ending) {
            reject(ending);
            return;
          }
          try {
            resolve(parseOcrReply(stdout, code));
          } catch (error) {
            reject(error);
          }
        }),
      );
    });

  return {
    recognize(path, options = {}) {
      return run(
        [
          "text",
          path,
          ...limits(options),
          "--max-chars",
          String(options.maxChars ?? OCR_MAX_CHARS),
        ],
        options,
      );
    },
    searchable(input, output, options = {}) {
      return run(["searchable", input, output, ...limits(options)], options);
    },
  };
}
