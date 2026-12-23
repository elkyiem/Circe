import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  SEARCHABLE_PDF_FILE,
  SEARCHABLE_PDF_KIND,
} from "../../../shared/save-file-names";
import { migratePond } from "../../database/migrations";
import { ensureAssetIndex } from "../duplicates/asset-index";
import { ensureExcerptTables } from "../excerpts/excerpt-index";
import { compileKeywordWhere } from "../keyword-query";
import { OcrError } from "../ocr/ocr-helper";
import { nextDocumentTextJobs, recordDocumentText } from "./document-text";
import { runDocumentTextBatch } from "./document-text-batch";
import type { DocumentTextBatchDeps } from "./document-text-batch";
import { pdfOcrVersion } from "./pdf-ocr";
import type { PdfOcrDeps } from "./pdf-ocr";
import { PDF_TEXT_VERSION } from "./pdf-text";
import type { PdfTextResult } from "./pdf-text";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const sha = (seed: string) => seed.padEnd(64, "0");

const RowSchema = z.object({
  status: z.string(),
  version: z.number(),
  attempts: z.number(),
  body: z.string().nullable(),
  error: z.string().nullable(),
});

function sourceOf(id: string, path: string): string {
  const body = `%PDF-1.4 ${path}`;
  return `${sha(`${id}${path}`)}:${body.length}`;
}

/** A runtime that recognises one fixed bill and writes no copy; each test overrides what it checks. */
function ocrDeps(overrides: Partial<PdfOcrDeps> = {}): PdfOcrDeps {
  return {
    recognize: async () => ({
      text: "Référence client : quillwortfacture",
      copyPath: null,
      cleanup: async () => {},
    }),
    searchableCopies: async () => false,
    storeCopy: async () => {},
    dropCopy: async () => {},
    ...overrides,
  };
}

describe.skipIf(!nativeSqliteAvailable())("scanned PDF queue", () => {
  let root: string;
  let sqlite: Database.Database;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pond-pdf-ocr-"));
    sqlite = new Database(":memory:");
    migratePond(sqlite);
    ensureAssetIndex(sqlite);
    ensureExcerptTables(sqlite);
    layers.clear();
  });

  afterEach(() => {
    sqlite.close();
    rmSync(root, { recursive: true, force: true });
  });

  /** The bytes only matter for the size check; the text layer comes from the `layers` table below. */
  function addSave(
    id: string,
    files: Array<{ path: string; kind?: string; seed?: string }>,
  ): void {
    mkdirSync(join(root, id), { recursive: true });
    const listed = files.map((file) => {
      writeFileSync(join(root, id, file.path), `%PDF-1.4 ${file.path}`);
      return {
        path: file.path,
        kind: file.kind ?? "document",
        sha256: sha(file.seed ?? `${id}${file.path}`),
        size: `%PDF-1.4 ${file.path}`.length,
      };
    });
    sqlite
      .prepare(
        "INSERT INTO saves (id, source, source_id, url, title, files) VALUES (?, 'local', ?, '', ?, ?)",
      )
      .run(id, id, id, JSON.stringify(listed));
  }

  function row(id: string) {
    return RowSchema.optional().parse(
      sqlite
        .prepare(
          "SELECT status, version, attempts, body, error FROM save_document_text WHERE save_id = ?",
        )
        .get(id),
    );
  }

  function search(query: string): Array<string> {
    return drizzle(sqlite)
      .select({ id: saves.id })
      .from(saves)
      .where(compileKeywordWhere(query))
      .all()
      .map((entry) => entry.id);
  }

  /** What the text layer of each file reads, by file name. */
  const layers = new Map<string, PdfTextResult>();

  function batchDeps(ocr?: PdfOcrDeps): DocumentTextBatchDeps {
    return {
      resolvePath: (saveId, path) => join(root, saveId, path),
      extract: async (path) =>
        layers.get(path.split("/").at(-1) ?? "") ?? {
          status: "empty",
          pages: 1,
        },
      ocr,
    };
  }

  it("reads PDFs left empty before recognition once, and only those", () => {
    addSave("scan", [{ path: "scan.pdf" }]);
    addSave("stamp", [{ path: "stamp.pdf" }]);
    addSave("typed", [{ path: "typed.pdf" }]);
    addSave("locked", [{ path: "locked.pdf" }]);
    recordDocumentText(sqlite, {
      saveId: "scan",
      source: sourceOf("scan", "scan.pdf"),
      status: "empty",
    });
    recordDocumentText(sqlite, {
      saveId: "stamp",
      source: sourceOf("stamp", "stamp.pdf"),
      status: "ok",
      body: "Scanned with Scanner",
    });
    recordDocumentText(sqlite, {
      saveId: "typed",
      source: sourceOf("typed", "typed.pdf"),
      status: "ok",
      body: "A typed letter. ".repeat(40),
    });
    recordDocumentText(sqlite, {
      saveId: "locked",
      source: sourceOf("locked", "locked.pdf"),
      status: "locked",
    });

    /** Without the helper, nothing changes from today. */
    expect(nextDocumentTextJobs(sqlite, 10)).toEqual([]);

    const jobs = nextDocumentTextJobs(sqlite, 10, Date.now(), { ocr: true });
    expect(
      jobs
        .map((job) => [job.saveId, job.version])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["scan", pdfOcrVersion()],
      ["stamp", pdfOcrVersion()],
    ]);
  });

  it("keeps recognised text when the helper goes missing", () => {
    addSave("scan", [{ path: "scan.pdf" }]);
    recordDocumentText(sqlite, {
      saveId: "scan",
      source: sourceOf("scan", "scan.pdf"),
      status: "ok",
      version: pdfOcrVersion(),
      body: "recognised words",
    });
    expect(nextDocumentTextJobs(sqlite, 10)).toEqual([]);
    expect(nextDocumentTextJobs(sqlite, 10, Date.now(), { ocr: true })).toEqual(
      [],
    );
  });

  it("never reads the searchable copy in place of the original", () => {
    /** `searchable-copy.pdf` sorts before `statement.pdf`, so only the kind keeps it out. */
    addSave("bill", [
      { path: "statement.pdf" },
      { path: SEARCHABLE_PDF_FILE, kind: SEARCHABLE_PDF_KIND },
    ]);
    addSave("plain", [{ path: "plain.pdf" }]);
    const jobs = nextDocumentTextJobs(sqlite, 10, Date.now(), { ocr: true });
    expect(
      jobs.map(({ saveId, path, hasCopy }) => ({ saveId, path, hasCopy })),
    ).toEqual([
      { saveId: "bill", path: "statement.pdf", hasCopy: true },
      { saveId: "plain", path: "plain.pdf", hasCopy: false },
    ]);
  });

  it("makes a scanned PDF findable by a word only the scan holds", async () => {
    addSave("scan", [{ path: "scan.pdf" }]);
    recordDocumentText(sqlite, {
      saveId: "scan",
      source: sourceOf("scan", "scan.pdf"),
      status: "empty",
    });
    layers.set("scan.pdf", { status: "empty", pages: 1 });
    const stored: Array<[string, string]> = [];
    const embedded: Array<string> = [];
    const result = await runDocumentTextBatch(sqlite, {
      ...batchDeps(
        ocrDeps({
          searchableCopies: async () => true,
          recognize: async (_path, { copy }) => ({
            text: "Référence client : quillwortfacture",
            copyPath: copy ? "/scratch/searchable-copy.pdf" : null,
            cleanup: async () => {},
          }),
          storeCopy: async (saveId, copyPath) => {
            stored.push([saveId, copyPath]);
          },
        }),
      ),
      onText: async (id) => {
        embedded.push(id);
      },
    });

    expect(result).toEqual({ state: "extracted", count: 1 });
    expect(row("scan")).toMatchObject({
      status: "ok",
      version: pdfOcrVersion(),
      body: "Référence client : quillwortfacture",
    });
    expect(search("quillwortfacture")).toEqual(["scan"]);
    expect(stored).toEqual([["scan", "/scratch/searchable-copy.pdf"]]);
    expect(embedded).toEqual(["scan"]);
    expect(await runDocumentTextBatch(sqlite, batchDeps(ocrDeps()))).toEqual({
      state: "idle",
    });
  });

  it("leaves typed PDFs as their text layer under the recognition version", async () => {
    addSave("typed", [{ path: "typed.pdf" }]);
    layers.set("typed.pdf", {
      status: "ok",
      text: "Heliotrope ledger. ".repeat(10),
      pages: 1,
    });
    const recognized: Array<string> = [];
    await runDocumentTextBatch(
      sqlite,
      batchDeps(
        ocrDeps({
          recognize: async (path) => {
            recognized.push(path);
            throw new Error("A typed PDF is never recognised.");
          },
        }),
      ),
    );
    expect(recognized).toEqual([]);
    expect(row("typed")).toMatchObject({
      status: "ok",
      version: pdfOcrVersion(),
    });
    /** Without the helper the same file is still current, so it is not read again. */
    expect(nextDocumentTextJobs(sqlite, 10)).toEqual([]);
  });

  it("retries a failing recognition a bounded number of times", async () => {
    addSave("scan", [{ path: "scan.pdf" }]);
    let clock = 0;
    const failing = ocrDeps({
      recognize: async () => {
        throw new OcrError("unreadable", "The PDF could not be opened.");
      },
    });
    const run = () =>
      runDocumentTextBatch(sqlite, { ...batchDeps(failing), now: () => clock });
    await run();
    expect(row("scan")).toMatchObject({
      status: "failed",
      attempts: 1,
      version: pdfOcrVersion(),
      error: "The PDF could not be opened.",
    });
    for (let attempt = 2; attempt <= 3; attempt += 1) {
      clock += 60 * 60_000;
      await run();
    }
    expect(row("scan")).toMatchObject({ attempts: 3 });
    clock += 60 * 60_000;
    expect(nextDocumentTextJobs(sqlite, 10, clock, { ocr: true })).toEqual([]);
  });

  it("records nothing when the worker stops mid-recognition", async () => {
    addSave("scan", [{ path: "scan.pdf" }]);
    const stopped = ocrDeps({
      recognize: async () => {
        throw new OcrError("aborted", "Text recognition was stopped.");
      },
    });
    await runDocumentTextBatch(sqlite, {
      ...batchDeps(stopped),
      closing: () => true,
    });
    expect(row("scan")).toBeUndefined();
  });

  it("stores plain text-layer versions while the helper is missing", async () => {
    addSave("scan", [{ path: "scan.pdf" }]);
    await runDocumentTextBatch(sqlite, batchDeps());
    expect(row("scan")).toMatchObject({
      status: "empty",
      version: PDF_TEXT_VERSION,
    });
  });
});
