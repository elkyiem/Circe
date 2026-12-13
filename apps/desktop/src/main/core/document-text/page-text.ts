import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { load } from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { WARCParser } from "warcio";

/**
 * Circé: the readable text of a website Save, read from the page archive the archive worker
 * wrote (`archive.warc.gz`). It lands in `save_document_text` like a PDF's text layer, so
 * keyword search, semantic search and the agent find words that only appear in the article.
 */

/** Bump when extraction changes, so every archived page is read again. */
export const PAGE_TEXT_VERSION = 1;
/** Same cap as PDFs: search needs the words, not every comment thread under the article. */
const PAGE_TEXT_MAX_CHARS = 100_000;
/** The recorder caps one body at 30 MB; a page document this large is an app shell or a dump, not an article. */
const PAGE_HTML_MAX_BYTES = 8 * 1024 * 1024;
/** The recorder caps a whole archive at 250 MB; anything larger was not written by it. */
const PAGE_ARCHIVE_MAX_BYTES = 512 * 1024 * 1024;
/** The page document is among the first records; a site crawl after it is never read. */
const PAGE_MAX_RECORDS = 5000;

export type PageTextStatus = "ok" | "empty" | "too-large";

export interface PageTextResult {
  status: PageTextStatus;
  text?: string;
}

interface PageTextLimits {
  maxChars: number;
  maxHtmlBytes: number;
  maxArchiveBytes: number;
}

const DEFAULT_LIMITS: PageTextLimits = {
  maxChars: PAGE_TEXT_MAX_CHARS,
  maxHtmlBytes: PAGE_HTML_MAX_BYTES,
  maxArchiveBytes: PAGE_ARCHIVE_MAX_BYTES,
};

/** Chrome, navigation and widgets: words a reader never searches for. */
const BOILERPLATE = [
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "canvas",
  "iframe",
  "object",
  "embed",
  "video",
  "audio",
  "picture",
  "img",
  "head",
  "nav",
  "header",
  "footer",
  "aside",
  "form",
  "button",
  "select",
  "dialog",
  "[hidden]",
  "[aria-hidden='true']",
  "[role='navigation']",
  "[role='banner']",
  "[role='contentinfo']",
  "[role='complementary']",
  "[role='search']",
  "[role='dialog']",
].join(", ");

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "blockquote",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "main",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);
/** List items and table rows end a line; paragraphs and headings end a paragraph. */
const LINE_TAGS = new Set(["li", "tr"]);
const CELL_TAGS = new Set(["td", "th"]);

/** A container counts as the article only when it holds a real share of the page's words. */
const MIN_CONTENT_CHARS = 200;

function normalizedUrl(value: string): string | null {
  try {
    const url = new URL(value);
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

function charsetOf(contentType: string | null | undefined): string {
  const match = /charset\s*=\s*"?([\w-]+)/i.exec(contentType ?? "");
  return match?.[1]?.toLowerCase() ?? "utf8";
}

/**
 * The recorder stores CDP's decoded text bodies as UTF-8 whatever the header says, so valid
 * UTF-8 wins; only raw bytes fall back to the declared charset.
 */
function decode(bytes: Uint8Array, contentType: string | null): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder(charsetOf(contentType)).decode(bytes);
    } catch {
      return new TextDecoder("utf-8").decode(bytes);
    }
  }
}

/**
 * Walks the tree once, collapsing source whitespace. Blocks ask for a break before the next
 * words instead of writing one, so markup indentation never turns into blank lines.
 */
function renderText(root: AnyNode, maxChars: number): string {
  let text = "";
  /** 0 none, 1 line break, 2 paragraph break; the strongest request since the last words wins. */
  let pending = 0;
  const brk = (level: number) => {
    pending = Math.max(pending, level);
  };
  const words = (value: string) => {
    const collapsed = value.replaceAll(/\s+/g, " ");
    if (pending > 0) {
      const trimmed = collapsed.trimStart();
      if (!trimmed) return;
      if (text) text = text.trimEnd() + "\n".repeat(pending);
      pending = 0;
      text += trimmed;
      return;
    }
    if (!text && !collapsed.trim()) return;
    text += collapsed;
  };
  const visit = (node: AnyNode): void => {
    if (text.length >= maxChars) return;
    if (node.type === "text") {
      words(node.data);
      return;
    }
    if (node.type !== "tag" && node.type !== "root") return;
    const name = node.type === "tag" ? node.name : "";
    if (name === "br") {
      brk(1);
      return;
    }
    const level = BLOCK_TAGS.has(name) ? 2 : LINE_TAGS.has(name) ? 1 : 0;
    brk(level);
    if (name === "li") words("- ");
    for (const child of node.children) visit(child);
    if (CELL_TAGS.has(name)) words(" ");
    brk(level);
  };
  visit(root);
  return text.replaceAll(/ {2,}/g, " ").slice(0, maxChars).trim();
}

/**
 * The readable text of one HTML document. Boilerplate goes first, then the page's own main
 * region or single article wins over the whole body when it carries enough words.
 */
export function htmlToPageText(
  html: string,
  maxChars = PAGE_TEXT_MAX_CHARS,
): string {
  const $ = load(html);
  $(BOILERPLATE).remove();
  const body = $("body").get(0) ?? $.root().get(0);
  if (!body) return "";
  const articles = $("article").toArray();
  const candidates: Array<Element> = [
    ...$("main, [role='main']").toArray(),
    ...(articles.length === 1 ? articles : []),
  ];
  for (const candidate of candidates) {
    if ($(candidate).text().trim().length >= MIN_CONTENT_CHARS) {
      return renderText(candidate, maxChars);
    }
  }
  return renderText(body, maxChars);
}

interface HtmlRecord {
  url: string;
  contentType: string | null;
  bytes: Uint8Array;
}

/** Reads one payload, giving up once it passes the cap. */
async function readPayload(
  reader: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array | null> {
  const chunks: Array<Uint8Array> = [];
  let size = 0;
  for await (const chunk of reader) {
    size += chunk.byteLength;
    if (size > maxBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * The page document: the HTML response for the Save's own URL, else the first successful HTML
 * response (the page after a redirect). Later records of a site crawl are other pages.
 */
async function findPageHtml(
  path: string,
  pageUrl: string | null,
  maxHtmlBytes: number,
): Promise<HtmlRecord | "too-large" | null> {
  const wanted = pageUrl ? normalizedUrl(pageUrl) : null;
  const source = createReadStream(path);
  try {
    const parser = new WARCParser(source);
    let first: HtmlRecord | "too-large" | null = null;
    let records = 0;
    for await (const record of parser) {
      records += 1;
      if (records > PAGE_MAX_RECORDS) break;
      if (record.warcType !== "response") continue;
      /** warcio types the status code loosely; a malformed one is not a page. */
      const status = Number(record.httpHeaders?.statusCode ?? 0);
      const contentType =
        record.httpHeaders?.headers.get("content-type") ?? null;
      if (status < 200 || status >= 300) continue;
      if (!/^\s*(text\/html|application\/xhtml\+xml)/i.test(contentType ?? ""))
        continue;
      const url = record.warcTargetURI ?? "";
      const matches = wanted !== null && normalizedUrl(url) === wanted;
      if (!matches && first) continue;
      const bytes = await readPayload(record.reader, maxHtmlBytes);
      const found = bytes ? { url, contentType, bytes } : "too-large";
      if (matches || !wanted) return found;
      first = found;
    }
    return first;
  } finally {
    source.destroy();
  }
}

/** Reads the archived page document and reduces it to readable text, capped like a PDF's. */
export async function extractArchivePageText(
  path: string,
  pageUrl: string | null,
  limits: Partial<PageTextLimits> = {},
): Promise<PageTextResult> {
  const { maxChars, maxHtmlBytes, maxArchiveBytes } = {
    ...DEFAULT_LIMITS,
    ...limits,
  };
  if ((await stat(path)).size > maxArchiveBytes) return { status: "too-large" };
  const record = await findPageHtml(path, pageUrl, maxHtmlBytes);
  if (record === "too-large") return { status: "too-large" };
  if (!record) return { status: "empty" };
  const text = htmlToPageText(
    decode(record.bytes, record.contentType),
    maxChars,
  );
  return text ? { status: "ok", text } : { status: "empty" };
}
