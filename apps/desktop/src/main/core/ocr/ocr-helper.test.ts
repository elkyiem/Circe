import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  OCR_MAX_CHARS,
  OCR_MAX_PAGES,
  OcrError,
  createOcrHelper,
  ocrDocumentText,
  ocrHelperPath,
  ocrTimeoutMs,
  parseOcrReply,
} from "./ocr-helper";
import type { OcrDocument } from "./ocr-helper";

const PAGE: OcrDocument["pages"][number] = {
  index: 0,
  width: 2480,
  height: 3508,
  text: "FACTURE N° 2024-118\nMontant à régler : 142,37 €",
  lines: [
    {
      text: "FACTURE N° 2024-118",
      box: [0.08, 0.1, 0.27, 0.016],
      confidence: 1,
    },
  ],
};

const REPLY = JSON.stringify({
  version: 1,
  ok: true,
  kind: "pdf",
  pageCount: 1,
  pages: [PAGE],
});

function code(run: () => void): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof OcrError ? error.code : "not-ocr-error";
  }
  return undefined;
}

describe("pond-ocr protocol", () => {
  it("parses a page with its lines", () => {
    const document = parseOcrReply(REPLY, 0);
    expect(document.pages[0]?.lines[0]?.box).toEqual([0.08, 0.1, 0.27, 0.016]);
    expect(ocrDocumentText(document)).toBe(PAGE.text);
  });

  it("names the helper's failures and refuses anything else", () => {
    const failure = (error: string) =>
      code(() =>
        parseOcrReply(
          JSON.stringify({ version: 1, ok: false, error, message: "x" }),
          4,
        ),
      );
    expect(failure("locked")).toBe("locked");
    expect(failure("unreadable")).toBe("unreadable");
    expect(failure("unsupported")).toBe("unsupported");
    expect(failure("something-new")).toBe("failed");
    expect(code(() => parseOcrReply("", null))).toBe("protocol");
    expect(code(() => parseOcrReply("Segmentation fault", 139))).toBe(
      "protocol",
    );
    expect(
      code(() => parseOcrReply(REPLY.replace('"version":1', '"version":2'), 0)),
    ).toBe("protocol");
    expect(
      code(() => parseOcrReply(JSON.stringify({ version: 1, ok: true }), 0)),
    ).toBe("protocol");
  });

  it("joins pages like a text layer and keeps the same cap", () => {
    const document: OcrDocument = {
      version: 1,
      ok: true,
      kind: "pdf",
      pageCount: 3,
      pages: [
        { ...PAGE, text: " first " },
        { ...PAGE, index: 1, text: "" },
        { ...PAGE, index: 2, text: "third" },
      ],
    };
    expect(ocrDocumentText(document)).toBe("first\n\nthird");
    expect(ocrDocumentText(document, 3)).toBe("fir");
    expect(OCR_MAX_CHARS).toBe(100_000);
  });

  it("gives longer documents more time, up to the page cap", () => {
    expect(ocrTimeoutMs(1)).toBe(40_000);
    expect(ocrTimeoutMs(10)).toBe(130_000);
    expect(ocrTimeoutMs(null)).toBe(ocrTimeoutMs(OCR_MAX_PAGES));
    expect(ocrTimeoutMs(10_000)).toBe(ocrTimeoutMs(OCR_MAX_PAGES));
  });
});

describe("finding pond-ocr", () => {
  const base = {
    isPackaged: false,
    resourcesPath: "/App/Contents/Resources",
    appPath: "/repo/apps/desktop",
    cwd: "/repo",
  };

  it("is never found off macOS", () => {
    expect(
      ocrHelperPath({ ...base, platform: "linux", exists: () => true }),
    ).toBeNull();
  });

  it("uses Contents/Resources/bin when packaged", () => {
    expect(
      ocrHelperPath({
        ...base,
        platform: "darwin",
        isPackaged: true,
        exists: () => true,
      }),
    ).toBe("/App/Contents/Resources/bin/pond-ocr");
  });

  it("uses the checkout's resources/bin in development and in the Circé host", () => {
    expect(
      ocrHelperPath({
        ...base,
        platform: "darwin",
        exists: (path) => path === "/repo/apps/desktop/resources/bin/pond-ocr",
      }),
    ).toBe("/repo/apps/desktop/resources/bin/pond-ocr");
    expect(
      ocrHelperPath({ ...base, platform: "darwin", exists: () => false }),
    ).toBeNull();
  });
});

/** A stand-in helper: a real executable that answers like `pond-ocr`, so the real spawn path runs. */
function scriptHelper(root: string, name: string, body: string): string {
  const path = join(root, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("running pond-ocr", () => {
  let root: string;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pond-ocr-runner-"));
    writeFileSync(join(root, "reply.json"), REPLY);
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("passes the caps and parses the answer", async () => {
    const args = join(root, "args.txt");
    const helper = createOcrHelper(
      scriptHelper(
        root,
        "answers",
        `printf '%s\\n' "$@" > '${args}'\ncat '${join(root, "reply.json")}'`,
      ),
    );
    const document = await helper.recognize("/a/scan.pdf", { maxPages: 900 });
    expect(document.pages).toHaveLength(1);
    expect(readFileSync(args, "utf8").trim().split("\n")).toEqual([
      "text",
      "/a/scan.pdf",
      "--max-pages",
      String(OCR_MAX_PAGES),
      "--max-chars",
      String(OCR_MAX_CHARS),
    ]);
    await helper.searchable("/a/scan.pdf", "/tmp/out.pdf", { maxPages: 3 });
    expect(readFileSync(args, "utf8").trim().split("\n")).toEqual([
      "searchable",
      "/a/scan.pdf",
      "/tmp/out.pdf",
      "--max-pages",
      "3",
    ]);
  });

  it("ends a helper that runs past its timeout", async () => {
    const helper = createOcrHelper(
      scriptHelper(root, "hangs", "exec sleep 30"),
    );
    await expect(
      helper.recognize("/a/scan.pdf", { timeoutMs: 50 }),
    ).rejects.toMatchObject({ code: "timeout" });
  });

  it("ends a helper when the worker stops", async () => {
    const helper = createOcrHelper(
      scriptHelper(root, "waits", "exec sleep 30"),
    );
    const stop = new AbortController();
    const running = helper.recognize("/a/scan.pdf", { signal: stop.signal });
    stop.abort();
    await expect(running).rejects.toMatchObject({ code: "aborted" });
    await expect(
      helper.recognize("/a/scan.pdf", { signal: stop.signal }),
    ).rejects.toMatchObject({ code: "aborted" });
  });

  it("reports a helper that cannot start", async () => {
    const path = join(root, "not-executable");
    writeFileSync(path, "plain text");
    await expect(
      createOcrHelper(path).recognize("/a/scan.pdf"),
    ).rejects.toMatchObject({ code: "failed" });
  });

  it("passes on a locked PDF and a helper that crashed", async () => {
    const locked = createOcrHelper(
      scriptHelper(
        root,
        "locked",
        `echo '{"version":1,"ok":false,"error":"locked","message":"x"}'\nexit 4`,
      ),
    );
    await expect(locked.recognize("/a/locked.pdf")).rejects.toMatchObject({
      code: "locked",
    });
    const crashed = createOcrHelper(scriptHelper(root, "crashes", "exit 139"));
    await expect(crashed.recognize("/a/scan.pdf")).rejects.toMatchObject({
      code: "protocol",
    });
  });
});
