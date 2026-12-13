import type Database from "better-sqlite3";
import { z } from "zod";
import { SEARCHABLE_PDF_KIND } from "../../../shared/save-file-names";
import { PAGE_TEXT_VERSION } from "./page-text";
import { REREAD_BELOW_CHARS, pdfOcrVersion } from "./pdf-ocr";
import { PDF_TEXT_VERSION } from "./pdf-text";

/**
 * `save_document_text` holds the text layer of each Save's PDF or, for a website Save with no
 * PDF, the readable text of its archived page. It is derived from the files in the Library, so
 * rebuilding the index empties it and this queue reads every file again.
 * Its triggers copy the text into the Save's search row (see `migrations.ts`).
 */

export type DocumentTextStatus =
  | "ok"
  | "empty"
  | "too-large"
  | "locked"
  | "failed"
  | "missing";

/** A file that fails three times stays failed until it changes or the extractor version does. */
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 15 * 60_000;

/**
 * One PDF per Save: the first by path, so the choice is stable between passes. Circé's
 * searchable copy is derived from that PDF, so it is never the one read; indexes made before
 * the copy was an auxiliary kind still list it among the assets.
 */
const PDF_ASSETS = `
  SELECT a.save_id, MIN(a.path) AS path, a.size, a.sha256 || ':' || a.size AS source,
    EXISTS (
      SELECT 1 FROM json_each(CASE WHEN json_valid(s.files) THEN s.files ELSE '[]' END) f
      WHERE json_extract(f.value, '$.kind') = '${SEARCHABLE_PDF_KIND}'
    ) AS has_copy
  FROM save_assets a
  JOIN saves s ON s.id = a.save_id AND s.deleted_at IS NULL
  WHERE (lower(COALESCE(a.mime_type, '')) = 'application/pdf'
    OR lower(a.path) LIKE '%.pdf')
    AND a.kind <> '${SEARCHABLE_PDF_KIND}'
  GROUP BY a.save_id`;

const IS_PAGE_ARCHIVE = "a.kind = 'archive' AND lower(a.path) LIKE '%.warc.gz'";

/** Circé: a Save's page archive, when the Save has no PDF; a PDF is the better text. */
const PAGE_ARCHIVES = `
  SELECT a.save_id, MIN(a.path) AS path, a.size, a.sha256 || ':' || a.size AS source, s.url
  FROM save_assets a
  JOIN saves s ON s.id = a.save_id AND s.deleted_at IS NULL
  WHERE ${IS_PAGE_ARCHIVE}
    AND a.save_id NOT IN (SELECT save_id FROM (${PDF_ASSETS}))
  GROUP BY a.save_id`;

/**
 * Every file the queue reads, with the extractor version its text must match. While Circé can
 * recognise scanned pages, PDFs are stored under the recognition version.
 */
const TEXT_SOURCES = `
  SELECT save_id, path, size, source, 'pdf' AS kind, NULL AS url,
    CASE WHEN @ocr = 1 THEN @pdfOcrVersion ELSE @pdfVersion END AS version, has_copy
  FROM (${PDF_ASSETS})
  UNION ALL
  SELECT save_id, path, size, source, 'page' AS kind, url, @pageVersion AS version, 0 AS has_copy
  FROM (${PAGE_ARCHIVES})`;

/**
 * A stored row also counts as current when it only differs by recognition: rows read with it
 * stay when the helper goes missing, and text-layer rows from before it stay unless they hold
 * no text or only a stamp, which is what a scanned PDF leaves.
 */
const CURRENT_VERSION = `(d.version = p.version
  OR (p.kind = 'pdf' AND @ocr = 0 AND d.version = @pdfOcrVersion)
  OR (p.kind = 'pdf' AND @ocr = 1 AND d.version = @pdfVersion
    AND d.status <> 'empty'
    AND NOT (d.status = 'ok' AND length(COALESCE(d.body, '')) < ${REREAD_BELOW_CHARS})))`;

const JobRowSchema = z.object({
  save_id: z.string(),
  path: z.string(),
  size: z.number(),
  source: z.string(),
  kind: z.enum(["pdf", "page"]),
  url: z.string().nullable(),
  version: z.number(),
  has_copy: z.number(),
});

export type DocumentTextKind = "pdf" | "page";

export interface DocumentTextJob {
  saveId: string;
  /** A PDF's text layer, or the readable text of an archived web page. */
  kind: DocumentTextKind;
  path: string;
  size: number;
  /** The file's hash and size, so a replaced file is read again. */
  source: string;
  /** The extractor version for this kind; a bump reads every file of that kind again. */
  version: number;
  /** The Save's URL, so the page document is picked out of the archive. */
  url: string | null;
  /** Circé: the Save already holds a searchable copy of this PDF. */
  hasCopy: boolean;
}

/** A row is settled when it matches the file and version, and is final, out of attempts, or backing off. */
export function nextDocumentTextJobs(
  sqlite: Database.Database,
  limit: number,
  now = Date.now(),
  /** Circé: scanned PDFs can be recognised on this host. */
  options: { ocr?: boolean } = {},
): Array<DocumentTextJob> {
  return z
    .array(JobRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT p.save_id, p.path, p.size, p.source, p.kind, p.url, p.version, p.has_copy
          FROM (${TEXT_SOURCES}) p
          WHERE NOT EXISTS (
            SELECT 1 FROM save_document_text d
            WHERE d.save_id = p.save_id AND d.source = p.source AND ${CURRENT_VERSION}
              AND (d.status NOT IN ('failed', 'missing')
                OR d.attempts >= ${MAX_ATTEMPTS}
                OR d.updated_at >= @retryBefore)
          )
          LIMIT @limit`,
        )
        .all({
          pdfVersion: PDF_TEXT_VERSION,
          pdfOcrVersion: pdfOcrVersion(),
          ocr: options.ocr ? 1 : 0,
          pageVersion: PAGE_TEXT_VERSION,
          retryBefore: now - RETRY_AFTER_MS,
          limit,
        }),
    )
    .map((row) => ({
      saveId: row.save_id,
      kind: row.kind,
      path: row.path,
      size: row.size,
      source: row.source,
      version: row.version,
      url: row.url,
      hasCopy: row.has_copy === 1,
    }));
}

export function recordDocumentText(
  sqlite: Database.Database,
  record: {
    saveId: string;
    source: string;
    status: DocumentTextStatus;
    /** The extractor version that produced this result; PDFs when left out. */
    version?: number;
    body?: string | null;
    error?: string | null;
    now?: number;
  },
): void {
  const failing = record.status === "failed" || record.status === "missing";
  sqlite
    .prepare(
      `INSERT INTO save_document_text (save_id, source, version, status, body, attempts, error, updated_at)
      VALUES (@saveId, @source, @version, @status, @body, @attempts, @error, @now)
      ON CONFLICT(save_id) DO UPDATE SET
        attempts = CASE WHEN @failing = 1
          THEN (CASE WHEN save_document_text.source = excluded.source
            AND save_document_text.version = excluded.version
            THEN save_document_text.attempts ELSE 0 END) + 1
          ELSE 0 END,
        source = excluded.source,
        version = excluded.version,
        status = excluded.status,
        body = CASE WHEN @failing = 1 AND save_document_text.source = excluded.source
          THEN save_document_text.body ELSE excluded.body END,
        error = excluded.error,
        updated_at = excluded.updated_at`,
    )
    .run({
      saveId: record.saveId,
      source: record.source,
      version: record.version ?? PDF_TEXT_VERSION,
      status: record.status,
      body: record.status === "ok" ? (record.body ?? null) : null,
      attempts: failing ? 1 : 0,
      failing: failing ? 1 : 0,
      error: record.error ?? null,
      now: record.now ?? Date.now(),
    });
}

/** Drops text for Saves that no longer hold a PDF or page archive, so search stops matching words that are gone. */
export function deleteOrphanDocumentText(sqlite: Database.Database): number {
  return sqlite
    .prepare(
      `DELETE FROM save_document_text
      WHERE save_id NOT IN (
        SELECT a.save_id FROM save_assets a
        WHERE lower(COALESCE(a.mime_type, '')) = 'application/pdf'
          OR lower(a.path) LIKE '%.pdf'
          OR (${IS_PAGE_ARCHIVE})
      )`,
    )
    .run().changes;
}

/** Matches the renderer's embedding text cap, so the excerpt never crowds out the rest of the Save. */
export const DOCUMENT_EXCERPT_CHARS = 2000;

const BodySchema = z.object({ body: z.string().nullable() });

/** The start of a Save's document text, for the Save's text embedding. */
export function documentTextExcerpt(
  sqlite: Database.Database,
  saveId: string,
  maxChars: number,
): string | null {
  const row = BodySchema.optional().parse(
    sqlite
      .prepare(
        "SELECT substr(body, 1, ?) AS body FROM save_document_text WHERE save_id = ? AND status = 'ok'",
      )
      .get(maxChars, saveId),
  );
  return row?.body || null;
}
