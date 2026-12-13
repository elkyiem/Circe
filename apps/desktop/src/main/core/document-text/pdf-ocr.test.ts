import { describe, expect, it, vi } from "vitest";
import { OcrError } from "../ocr/ocr-helper";
import {
  MIN_LAYER_CHARS_PER_PAGE,
  OCR_TEXT_VERSION,
  hasUsableTextLayer,
  pdfOcrVersion,
  readPdfWithOcr,
} from "./pdf-ocr";
import type { PdfOcrDeps } from "./pdf-ocr";
import { PDF_TEXT_VERSION } from "./pdf-text";

const RECOGNIZED = "FACTURE N° 2024-118\nMontant à régler : 142,37 €";

/** Plain stand-ins for the runtime; spies only observe them. */
function deps(overrides: Partial<PdfOcrDeps> = {}) {
  const cleanups: Array<string> = [];
  const runtime: Required<PdfOcrDeps> = {
    async recognize(path, options) {
      return {
        text: RECOGNIZED,
        copyPath: options.copy ? "/scratch/searchable-copy.pdf" : null,
        cleanup: async () => {
          cleanups.push(path);
        },
      };
    },
    async searchableCopies() {
      return true;
    },
    async storeCopy() {},
    async dropCopy() {},
    warn() {},
    ...overrides,
  };
  const calls = {
    recognize: vi.spyOn(runtime, "recognize"),
    storeCopy: vi.spyOn(runtime, "storeCopy"),
    dropCopy: vi.spyOn(runtime, "dropCopy"),
    warn: vi.spyOn(runtime, "warn"),
  };
  return { deps: runtime, calls, cleanups };
}

const job = { saveId: "scan", hasCopy: false };

describe("scanned PDF detection", () => {
  it("keeps a typed text layer and recognises an empty or stamped one", () => {
    expect(hasUsableTextLayer({ status: "empty", pages: 1 })).toBe(false);
    expect(
      hasUsableTextLayer({
        status: "ok",
        text: "Scanned with Scanner",
        pages: 1,
      }),
    ).toBe(false);
    expect(
      hasUsableTextLayer({
        status: "ok",
        text: "x".repeat(MIN_LAYER_CHARS_PER_PAGE),
        pages: 1,
      }),
    ).toBe(true);
    /** The same stamp on every page of a ten-page scan is still only a stamp. */
    expect(
      hasUsableTextLayer({
        status: "ok",
        text: "Page 1 of 10 Scanned with Scanner ".repeat(10),
        pages: 10,
      }),
    ).toBe(false);
    expect(
      hasUsableTextLayer({ status: "ok", text: "a ".repeat(500), pages: 20 }),
    ).toBe(false);
    /** A long book's capped text is plenty, whatever its page count. */
    expect(
      hasUsableTextLayer({
        status: "ok",
        text: "word ".repeat(20_000),
        pages: 900,
      }),
    ).toBe(true);
    expect(hasUsableTextLayer({ status: "locked" })).toBe(false);
  });

  it("stores recognised PDFs under their own version", () => {
    expect(pdfOcrVersion()).toBe(PDF_TEXT_VERSION * 1000 + OCR_TEXT_VERSION);
    expect(pdfOcrVersion()).not.toBe(PDF_TEXT_VERSION);
    expect(pdfOcrVersion(2)).toBe(2000 + OCR_TEXT_VERSION);
  });
});

describe("reading a PDF with text recognition", () => {
  it("leaves a PDF with a text layer alone", async () => {
    const { deps: d, calls } = deps();
    const layer = {
      status: "ok" as const,
      text: "word ".repeat(100),
      pages: 1,
    };
    expect(await readPdfWithOcr(job, "/a.pdf", layer, d)).toBe(layer);
    expect(calls.recognize).not.toHaveBeenCalled();
    expect(calls.dropCopy).not.toHaveBeenCalled();
  });

  it("drops a copy made from an older scan once the file has its own text", async () => {
    const { deps: d, calls } = deps();
    const layer = {
      status: "ok" as const,
      text: "word ".repeat(100),
      pages: 1,
    };
    await readPdfWithOcr({ saveId: "scan", hasCopy: true }, "/a.pdf", layer, d);
    expect(calls.dropCopy).toHaveBeenCalledWith("scan");
    expect(calls.storeCopy).not.toHaveBeenCalled();
  });

  it("recognises a scan, stores the text and the searchable copy", async () => {
    const { deps: d, calls, cleanups } = deps();
    const result = await readPdfWithOcr(
      job,
      "/scan.pdf",
      { status: "empty", pages: 3 },
      d,
    );
    expect(result).toEqual({ status: "ok", text: RECOGNIZED });
    expect(calls.recognize).toHaveBeenCalledWith("/scan.pdf", {
      pages: 3,
      copy: true,
    });
    expect(calls.storeCopy).toHaveBeenCalledWith(
      "scan",
      "/scratch/searchable-copy.pdf",
    );
    expect(cleanups).toEqual(["/scan.pdf"]);
  });

  it("writes no copy when Searchable PDF Copies is off", async () => {
    const { deps: d, calls } = deps({ searchableCopies: async () => false });
    const result = await readPdfWithOcr(
      job,
      "/scan.pdf",
      { status: "empty" },
      d,
    );
    expect(result.status).toBe("ok");
    expect(calls.recognize).toHaveBeenCalledWith("/scan.pdf", {
      pages: null,
      copy: false,
    });
    expect(calls.storeCopy).not.toHaveBeenCalled();
  });

  it("keeps the stamp when recognition finds less, and settles a blank scan as empty", async () => {
    const blank = deps({
      recognize: async () => ({
        text: "",
        copyPath: "/scratch/c.pdf",
        cleanup: async () => {},
      }),
    });
    expect(
      await readPdfWithOcr(job, "/blank.pdf", { status: "empty" }, blank.deps),
    ).toEqual({ status: "empty" });
    expect(blank.calls.storeCopy).not.toHaveBeenCalled();

    const stamped = deps({
      recognize: async () => ({
        text: "",
        copyPath: null,
        cleanup: async () => {},
      }),
    });
    expect(
      await readPdfWithOcr(
        job,
        "/stamped.pdf",
        { status: "ok", text: "Scanned", pages: 1 },
        stamped.deps,
      ),
    ).toEqual({ status: "ok", text: "Scanned" });
  });

  it("falls back to a short text layer when recognition fails, and throws without one", async () => {
    const failing = deps({
      recognize: async () => {
        throw new OcrError("timeout", "Text recognition took too long.");
      },
    });
    expect(
      await readPdfWithOcr(
        job,
        "/stamped.pdf",
        { status: "ok", text: "Scanned", pages: 1 },
        failing.deps,
      ),
    ).toEqual({
      status: "ok",
      text: "Scanned",
      error: "Text recognition failed: Text recognition took too long.",
    });
    await expect(
      readPdfWithOcr(job, "/scan.pdf", { status: "empty" }, failing.deps),
    ).rejects.toThrow("took too long");
  });

  it("lets a stopped recognition end the file without settling it", async () => {
    const stopped = deps({
      recognize: async () => {
        throw new OcrError("aborted", "Text recognition was stopped.");
      },
    });
    await expect(
      readPdfWithOcr(
        job,
        "/stamped.pdf",
        { status: "ok", text: "Scanned", pages: 1 },
        stopped.deps,
      ),
    ).rejects.toThrow("stopped");
  });

  it("keeps the text when the copy cannot be stored", async () => {
    const {
      deps: d,
      calls,
      cleanups,
    } = deps({
      storeCopy: async () => {
        throw new Error("Library is read-only");
      },
    });
    expect(
      await readPdfWithOcr(job, "/scan.pdf", { status: "empty" }, d),
    ).toEqual({ status: "ok", text: RECOGNIZED });
    expect(calls.warn).toHaveBeenCalledOnce();
    expect(cleanups).toEqual(["/scan.pdf"]);
  });

  it("never recognises locked or oversized PDFs", async () => {
    const { deps: d, calls } = deps();
    expect(
      await readPdfWithOcr(job, "/l.pdf", { status: "locked" }, d),
    ).toEqual({ status: "locked" });
    expect(
      await readPdfWithOcr(job, "/b.pdf", { status: "too-large" }, d),
    ).toEqual({ status: "too-large" });
    expect(calls.recognize).not.toHaveBeenCalled();
  });
});
