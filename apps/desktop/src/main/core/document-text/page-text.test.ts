import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WARCRecord, WARCSerializer } from "warcio";
import { z } from "zod";
import { migratePond } from "../../database/migrations";
import { ensureAssetIndex } from "../duplicates/asset-index";
import { ensureExcerptTables } from "../excerpts/excerpt-index";
import { compileKeywordWhere } from "../keyword-query";
import {
  deleteOrphanDocumentText,
  documentTextExcerpt,
  nextDocumentTextJobs,
} from "./document-text";
import { runDocumentTextBatch } from "./document-text-batch";
import {
  PAGE_TEXT_VERSION,
  extractArchivePageText,
  htmlToPageText,
} from "./page-text";
import { PDF_TEXT_VERSION } from "./pdf-text";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

interface FixtureRecord {
  url: string;
  body?: string;
  /** Raw payload bytes, for a body that is not UTF-8. */
  bytes?: Uint8Array;
  contentType?: string;
  status?: number;
  type?: "response" | "request";
}

/** A gzipped WARC like the archive worker writes, built in memory so the test needs no fixture file. */
async function warcWith(records: Array<FixtureRecord>): Promise<Buffer> {
  const parts: Array<Uint8Array> = [];
  for (const record of records) {
    const bytes = record.bytes ?? new TextEncoder().encode(record.body ?? "");
    async function* payload() {
      yield bytes;
    }
    const status = record.status ?? 200;
    const warc = WARCRecord.create(
      {
        url: record.url,
        type: record.type ?? "response",
        httpHeaders: {
          "Content-Type": record.contentType ?? "text/html; charset=utf-8",
        },
        statusline:
          record.type === "request"
            ? `GET ${new URL(record.url).pathname} HTTP/1.1`
            : `HTTP/1.1 ${status} ${status === 200 ? "OK" : "Moved"}`,
      },
      payload(),
    );
    parts.push(await WARCSerializer.serialize(warc, { gzip: true }));
  }
  return Buffer.concat(parts);
}

const ARTICLE_PAGE = `<!doctype html>
<html><head><title>Field notes</title><style>.x{color:red}</style>
<script>var tracking = "pixelwombat";</script></head>
<body>
  <nav><a href="/">Home</a> <a href="/about">Navigationalwords</a></nav>
  <header><p>Subscribe to Headerbanner</p></header>
  <main>
    <h1>The quiet otter</h1>
    <p>An otter called <b> Juniper </b>
       floats on the river.</p>
    <p>${"The otter studies kelp and pebbles at dawn. ".repeat(6)}</p>
    <ul><li>Kelp</li><li>Pebbles</li></ul>
    <pre>  keep   spacing</pre>
  </main>
  <aside>Sidebarcrumbs</aside>
  <footer>Copyright footerling</footer>
</body></html>`;

describe("page text from HTML", () => {
  it("keeps the main region and drops navigation, scripts and chrome", () => {
    const text = htmlToPageText(ARTICLE_PAGE);
    expect(
      text.startsWith(
        "The quiet otter\n\nAn otter called Juniper floats on the river.",
      ),
    ).toBe(true);
    expect(text).toContain("- Kelp\n- Pebbles");
    expect(text.endsWith("- Kelp\n- Pebbles\n\nkeep spacing")).toBe(true);
    for (const noise of [
      "pixelwombat",
      "Navigationalwords",
      "Headerbanner",
      "Sidebarcrumbs",
      "footerling",
      "color:red",
    ]) {
      expect(text).not.toContain(noise);
    }
  });

  it("falls back to the body when no main region carries the article", () => {
    const html = `<body><main>Tiny</main><div><p>Body paragraph one.</p><p>Body paragraph two.</p></div></body>`;
    expect(htmlToPageText(html)).toBe(
      "Tiny\n\nBody paragraph one.\n\nBody paragraph two.",
    );
  });

  it("caps the text it keeps", () => {
    expect(htmlToPageText("<p>alpha beta gamma</p>", 10)).toBe("alpha beta");
  });
});

describe("page text from a WARC", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pond-page-text-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  async function archive(records: Array<FixtureRecord>): Promise<string> {
    const path = join(root, `${records.length}-${Math.random()}.warc.gz`);
    writeFileSync(path, await warcWith(records));
    return path;
  }

  it("reads the Save's own page, not its stylesheets or other crawled pages", async () => {
    const path = await archive([
      {
        url: "https://example.test/style.css",
        body: "body{}",
        contentType: "text/css",
      },
      {
        url: "https://example.test/other",
        body: "<p>Unrelated sibling page</p>",
      },
      {
        url: "https://example.test/post",
        body: "<p>Archived saxophone heron</p>",
      },
    ]);
    expect(
      await extractArchivePageText(path, "https://example.test/post#top"),
    ).toEqual({
      status: "ok",
      text: "Archived saxophone heron",
    });
  });

  it("takes the first successful HTML response when the URL redirected", async () => {
    const path = await archive([
      { url: "https://example.test/a", body: "", status: 301 },
      { url: "https://example.test/a", body: "", type: "request" },
      { url: "https://example.test/b", body: "<p>Landed here</p>" },
      { url: "https://example.test/c", body: "<p>Later page</p>" },
    ]);
    expect(
      await extractArchivePageText(path, "https://example.test/a"),
    ).toEqual({
      status: "ok",
      text: "Landed here",
    });
  });

  it("reports pages without text and oversized documents", async () => {
    const noHtml = await archive([
      {
        url: "https://example.test/img.png",
        bytes: new Uint8Array([1, 2]),
        contentType: "image/png",
      },
    ]);
    expect(await extractArchivePageText(noHtml, null)).toEqual({
      status: "empty",
    });

    const blank = await archive([
      {
        url: "https://example.test/",
        body: "<body><script>x()</script></body>",
      },
    ]);
    expect(await extractArchivePageText(blank, null)).toEqual({
      status: "empty",
    });

    const big = await archive([
      { url: "https://example.test/", body: `<p>${"word ".repeat(100)}</p>` },
    ]);
    expect(
      await extractArchivePageText(big, null, { maxHtmlBytes: 50 }),
    ).toEqual({
      status: "too-large",
    });
    expect(
      await extractArchivePageText(big, null, { maxArchiveBytes: 10 }),
    ).toEqual({
      status: "too-large",
    });
  });

  it("decodes a raw body in its declared charset", async () => {
    const path = await archive([
      {
        url: "https://example.test/",
        bytes: Uint8Array.from([
          0x3c, 0x70, 0x3e, 0x63, 0x61, 0x66, 0xe9, 0x3c, 0x2f, 0x70, 0x3e,
        ]),
        contentType: "text/html; charset=iso-8859-1",
      },
    ]);
    expect(await extractArchivePageText(path, null)).toEqual({
      status: "ok",
      text: "café",
    });
  });
});

const sha = (seed: string) => seed.padEnd(64, "0");

interface SaveFile {
  path: string;
  kind: string;
  mimeType: string;
  sha256: string;
  size: number;
}

const StatusSchema = z.object({
  status: z.string(),
  version: z.number(),
  body: z.string().nullable(),
});

describe.skipIf(!nativeSqliteAvailable())("page text queue", () => {
  let root: string;
  let sqlite: Database.Database;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "pond-page-text-queue-"));
    sqlite = new Database(":memory:");
    migratePond(sqlite);
    ensureAssetIndex(sqlite);
    ensureExcerptTables(sqlite);
  });

  afterEach(() => {
    sqlite.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function addSave(
    id: string,
    input: {
      url: string;
      description?: string;
      page?: string;
      pdf?: boolean;
      seed?: string;
    },
  ): Promise<void> {
    mkdirSync(join(root, id), { recursive: true });
    const files: Array<SaveFile> = [];
    if (input.page !== undefined) {
      const bytes = await warcWith([{ url: input.url, body: input.page }]);
      writeFileSync(join(root, id, "archive.warc.gz"), bytes);
      files.push({
        path: "archive.warc.gz",
        kind: "archive",
        mimeType: "application/warc",
        sha256: sha(input.seed ?? id),
        size: bytes.byteLength,
      });
    }
    if (input.pdf) {
      files.push({
        path: "paper.pdf",
        kind: "document",
        mimeType: "application/pdf",
        sha256: sha(`${id}-pdf`),
        size: 3,
      });
    }
    sqlite
      .prepare(
        "INSERT INTO saves (id, source, source_id, url, title, description, files) VALUES (?, 'web', ?, ?, ?, ?, ?)",
      )
      .run(
        id,
        id,
        input.url,
        id,
        input.description ?? null,
        JSON.stringify(files),
      );
  }

  const deps = {
    resolvePath: (saveId: string, path: string) => join(root, saveId, path),
    extract: async () => ({ status: "ok" as const, text: "pdf text layer" }),
  };

  function search(query: string): Array<string> {
    return drizzle(sqlite)
      .select({ id: saves.id })
      .from(saves)
      .where(compileKeywordWhere(query))
      .all()
      .map((row) => row.id);
  }

  function row(id: string) {
    return StatusSchema.optional().parse(
      sqlite
        .prepare(
          "SELECT status, version, body FROM save_document_text WHERE save_id = ?",
        )
        .get(id),
    );
  }

  it("queues archived pages, but a Save with a PDF keeps its PDF", async () => {
    await addSave("page", {
      url: "https://example.test/page",
      page: "<p>x</p>",
    });
    await addSave("paper", {
      url: "https://example.test/paper",
      page: "<p>x</p>",
      pdf: true,
    });
    await addSave("bare", { url: "https://example.test/bare" });

    const jobs = nextDocumentTextJobs(sqlite, 10);
    expect(
      jobs.map(({ saveId, kind, path, url, version }) => ({
        saveId,
        kind,
        path,
        url,
        version,
      })),
    ).toEqual([
      {
        saveId: "paper",
        kind: "pdf",
        path: "paper.pdf",
        url: null,
        version: PDF_TEXT_VERSION,
      },
      {
        saveId: "page",
        kind: "page",
        path: "archive.warc.gz",
        url: "https://example.test/page",
        version: PAGE_TEXT_VERSION,
      },
    ]);
  });

  it("makes a word from the article body searchable and feeds the excerpt", async () => {
    await addSave("post", {
      url: "https://example.test/post",
      description: "A short teaser",
      page: "<nav>Menu</nav><article><p>The marzipan lighthouse keeper sings.</p></article>",
    });
    expect(search("marzipan")).toEqual([]);

    const embedded: Array<string> = [];
    const result = await runDocumentTextBatch(sqlite, {
      ...deps,
      onText: async (id) => {
        embedded.push(id);
      },
    });

    expect(result).toEqual({ state: "extracted", count: 1 });
    expect(search("marzipan")).toEqual(["post"]);
    expect(search("teaser")).toEqual(["post"]);
    expect(search("menu")).toEqual([]);
    expect(row("post")).toEqual({
      status: "ok",
      version: PAGE_TEXT_VERSION,
      body: "The marzipan lighthouse keeper sings.",
    });
    expect(embedded).toEqual(["post"]);
    expect(documentTextExcerpt(sqlite, "post", 7)).toBe("The mar");
    expect(await runDocumentTextBatch(sqlite, deps)).toEqual({ state: "idle" });
  });

  it("backfills archives saved before page text existed and re-reads a replaced archive", async () => {
    await addSave("old", {
      url: "https://example.test/old",
      page: "<p>Velvet anchor</p>",
    });
    await runDocumentTextBatch(sqlite, deps);
    expect(search("velvet")).toEqual(["old"]);

    const bytes = await warcWith([
      { url: "https://example.test/old", body: "<p>Copper kite</p>" },
    ]);
    writeFileSync(join(root, "old", "archive.warc.gz"), bytes);
    sqlite.prepare("UPDATE saves SET files = ? WHERE id = 'old'").run(
      JSON.stringify([
        {
          path: "archive.warc.gz",
          kind: "archive",
          sha256: sha("new"),
          size: bytes.byteLength,
        },
      ]),
    );
    await runDocumentTextBatch(sqlite, deps);
    expect(search("copper")).toEqual(["old"]);
    expect(search("velvet")).toEqual([]);

    sqlite.prepare("UPDATE saves SET files = '[]' WHERE id = 'old'").run();
    expect(deleteOrphanDocumentText(sqlite)).toBe(1);
    expect(search("copper")).toEqual([]);
  });

  it("settles a page without text and a missing archive like a PDF", async () => {
    await addSave("blank", {
      url: "https://example.test/blank",
      page: "<script>x</script>",
    });
    await addSave("gone", {
      url: "https://example.test/gone",
      page: "<p>x</p>",
    });
    rmSync(join(root, "gone", "archive.warc.gz"));

    await runDocumentTextBatch(sqlite, deps);
    expect(row("blank")).toEqual({
      status: "empty",
      version: PAGE_TEXT_VERSION,
      body: null,
    });
    expect(row("gone")).toMatchObject({ status: "missing" });
    expect(nextDocumentTextJobs(sqlite, 10)).toEqual([]);
  });
});
