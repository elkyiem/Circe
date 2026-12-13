import { createHash } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { extractPdfText } from "../document-text/pdf-text";
import { createOcrHelper, ocrDocumentText } from "./ocr-helper";

/**
 * Runs the real `pond-ocr` when it was built (`pnpm --filter @pond/desktop build:ocr`) on a
 * Mac, and skips elsewhere, like the other native checks.
 */
const BINARY = resolve(
  import.meta.dirname,
  "../../../../resources/bin/pond-ocr",
);
const available = process.platform === "darwin" && existsSync(BINARY);

const WIDTH = 1240;
const HEIGHT = 1754;

/** A page of text rendered to a JPEG, the way a scanner or a phone delivers it. */
async function scanJpeg(lines: Array<string>): Promise<Buffer> {
  const text = lines
    .map(
      (line, index) =>
        `<text x="110" y="${200 + index * 70}" font-family="Times New Roman" font-size="34" fill="#222">${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="100%" height="100%" fill="#fbfaf6"/>${text}</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 75 }).toBuffer();
}

/** One A4 page holding only that JPEG: a scanned PDF with no text layer. */
function scannedPdf(jpeg: Buffer): Buffer {
  const content = "q 595 0 0 842 0 0 cm /Im0 Do Q";
  const objects: Array<Buffer> = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    Buffer.from(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>",
    ),
    Buffer.from(
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ),
    Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width ${WIDTH} /Height ${HEIGHT} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      ),
      jpeg,
      Buffer.from("\nendstream"),
    ]),
  ];
  const parts: Array<Buffer> = [Buffer.from("%PDF-1.4\n")];
  let length = parts[0]?.length ?? 0;
  const offsets = objects.map((object, index) => {
    const chunk = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`),
      object,
      Buffer.from("\nendobj\n"),
    ]);
    const offset = length;
    parts.push(chunk);
    length += chunk.length;
    return offset;
  });
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets)
    tail += `${String(offset).padStart(10, "0")} 00000 n \n`;
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`;
  parts.push(Buffer.from(tail));
  return Buffer.concat(parts);
}

const FRENCH = [
  "FACTURE N° 2024-118",
  "Électricité — période de décembre 2026",
  "Montant à régler : 142,37 € avant le 15 janvier",
  "Référence client : quillwortfacture",
];
const ENGLISH = [
  "PAYSLIP NOVEMBER 2026",
  "Gross salary: 3,250.00 EUR",
  "Net pay after deductions: 2,512.40 EUR",
  "Employer reference: bracklewhistle",
];

const sha = (path: string) =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

describe.skipIf(!available)("pond-ocr on this Mac", () => {
  let root: string;
  let french: string;
  let english: string;
  let photo: string;
  const helper = createOcrHelper(BINARY);

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-ocr-native-"));
    french = join(root, "facture.pdf");
    english = join(root, "payslip.pdf");
    photo = join(root, "letter.jpg");
    writeFileSync(french, scannedPdf(await scanJpeg(FRENCH)));
    writeFileSync(english, scannedPdf(await scanJpeg(ENGLISH)));
    writeFileSync(photo, await scanJpeg(FRENCH));
  });

  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("reads French and English scans that have no text layer", async () => {
    expect(await extractPdfText(french)).toEqual({ status: "empty", pages: 1 });
    const fr = ocrDocumentText(await helper.recognize(french));
    expect(fr).toContain("Montant à régler");
    expect(fr).toContain("142,37 €");
    expect(fr).toContain("quillwortfacture");
    expect(fr.indexOf("FACTURE")).toBeLessThan(fr.indexOf("Montant"));
    const en = ocrDocumentText(await helper.recognize(english));
    expect(en).toContain("Net pay after deductions: 2,512.40 EUR");
    expect(en).toContain("bracklewhistle");
  });

  it("reads a photo of a page", async () => {
    const document = await helper.recognize(photo);
    expect(document.kind).toBe("image");
    expect(ocrDocumentText(document)).toContain("quillwortfacture");
  });

  it("writes a searchable copy with a text layer and leaves the original as it was", async () => {
    const before = sha(french);
    const copy = join(root, "searchable-copy.pdf");
    const document = await helper.searchable(french, copy);
    expect(document.pageCount).toBe(1);
    expect(sha(french)).toBe(before);
    const layer = await extractPdfText(copy);
    expect(layer.status).toBe("ok");
    expect(layer.text).toContain("quillwortfacture");
    expect(layer.text).toContain("142,37");
    /** The page image is drawn as it was, not rasterised again, so the copy stays near the original's size. */
    expect(readFileSync(copy).byteLength).toBeLessThan(
      readFileSync(french).byteLength * 3,
    );
  });

  it("refuses a missing file and a file that is no image", async () => {
    await expect(
      helper.recognize(join(root, "nope.pdf")),
    ).rejects.toMatchObject({ code: "unreadable" });
    const notes = join(root, "notes.txt");
    writeFileSync(notes, "hello");
    await expect(helper.recognize(notes)).rejects.toMatchObject({
      code: "unsupported",
    });
  });
});
