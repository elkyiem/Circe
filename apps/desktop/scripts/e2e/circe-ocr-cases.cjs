const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { existsSync } = require("node:fs");
const nodePath = require("node:path");
const { deviceFile, eventually, purge } = require("./fixtures.cjs");

/**
 * Circé: scanned PDFs and photos of documents are read with Apple Vision (`pond-ocr`). These
 * scenarios need the helper built into resources/bin (`pnpm --filter @pond/desktop build:ocr`)
 * and AC power, because the document text worker and the enrichment owner pause on battery.
 */

/** The idle gate of the document text worker, its batch gap and recognition sit between import and search. */
const OCR_TIMEOUT_MS = 5 * 60_000;
const HELPER = nodePath.resolve(__dirname, "../../resources/bin/pond-ocr");
const SEARCHABLE_PDF_KIND = "searchable_pdf";
const SEARCHABLE_PDF_FILE = "searchable-copy.pdf";
const APPLE_VISION_OCR_MODEL = "apple-vision/ocr:v1";
const WIDTH = 1240;
const HEIGHT = 1754;

function onBatteryPower() {
  if (process.platform !== "darwin") return false;
  try {
    return execFileSync("pmset", ["-g", "batt"], {
      encoding: "utf8",
    }).includes("'Battery Power'");
  } catch {
    return false;
  }
}

/** Why recognition cannot be proven on this machine, or null when it can. */
function skipReason() {
  if (process.platform !== "darwin") return "Apple Vision is macOS only";
  if (!existsSync(HELPER)) return "pond-ocr is not built";
  if (onBatteryPower()) return "the Mac is on battery";
  return null;
}

/** A page of text drawn on a canvas in the page and taken as a JPEG, the way a scanner delivers it. */
function scanJpeg(run, lines) {
  return run(
    `(() => { const canvas = document.createElement('canvas'); canvas.width = ${WIDTH}; canvas.height = ${HEIGHT}; const context = canvas.getContext('2d'); context.fillStyle = '#fbfaf6'; context.fillRect(0, 0, ${WIDTH}, ${HEIGHT}); context.fillStyle = '#222222'; context.font = '34px Georgia, "Times New Roman", serif'; ${JSON.stringify(lines)}.forEach((line, index) => context.fillText(line, 110, 200 + index * 70)); return canvas.toDataURL('image/jpeg', 0.8).split(',')[1]; })()`,
  );
}

/** One A4 page holding only the JPEG: a scanned PDF with no text layer. */
function scannedPdf(jpeg) {
  const content = "q 595 0 0 842 0 0 cm /Im0 Do Q";
  const objects = [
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
  const parts = [Buffer.from("%PDF-1.4\n")];
  let length = parts[0].length;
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

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * A word unique to the run that recognition reads reliably: raw hex is misread now and then
 * ("ff" as "fi"), so each hex digit becomes a plain syllable.
 */
const SYLLABLES = [
  "ba",
  "de",
  "go",
  "ku",
  "ma",
  "pe",
  "so",
  "tu",
  "za",
  "ke",
  "mo",
  "pu",
  "sa",
  "te",
  "zo",
  "bu",
];
function scanWord(prefix, nonce) {
  const hex = nonce.replaceAll("-", "").slice(0, 6);
  return (
    prefix +
    [...hex].map((digit) => SYLLABLES[Number.parseInt(digit, 16)]).join("")
  );
}

/** A French bill whose only searchable word sits in the scan's pixels. */
function billLines(word) {
  return [
    "FACTURE N° 2024-118",
    "Électricité — période de décembre",
    "Montant à régler : 142,37 € avant le 15 janvier",
    `Référence client : ${word}`,
  ];
}

async function importScan(controls, name, lines) {
  const jpeg = Buffer.from(await scanJpeg(controls.run, lines), "base64");
  const pdf = scannedPdf(jpeg);
  const path = await deviceFile(
    controls,
    name,
    pdf.toString("base64"),
    "application/pdf",
  );
  const imported = await controls.query("saves.importFiles", { paths: [path] });
  assert.equal(imported.ok, true, JSON.stringify(imported));
  return { ids: imported.ids, sha: sha256(pdf) };
}

exports.circeOcrCases = [
  {
    id: "search.scanned-pdf-text-and-searchable-copy",
    queries: [
      "settings.getPrefs",
      "settings.setPrefs",
      "saves.importFiles",
      "saves.get",
      "saves.documentExcerpt",
      "saves.searchFts",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, nonce, mode } = controls;
      const word = scanWord("quillwort", nonce);
      const prefs = await query("settings.getPrefs");
      const ids = [];
      try {
        await query("settings.setPrefs", {
          storage: { searchablePdfCopies: true },
        });
        const scan = await importScan(
          controls,
          `facture-${nonce}.pdf`,
          billLines(word),
        );
        ids.push(...scan.ids);
        const reason = skipReason();
        if (reason) {
          // Without the helper the scan keeps today's behaviour: no text, nothing found.
          const pending = await query("saves.documentExcerpt", { id: ids[0] });
          assert.equal(pending.id, ids[0]);
          const searched = await query("saves.searchFts", { q: word });
          assert.ok(Array.isArray(searched.ids));
          const save = await query("saves.get", { id: ids[0] });
          assert.ok(
            !save.files.some((file) => file.kind === SEARCHABLE_PDF_KIND),
          );
          console.log(`E2E_CASE_SKIPPED ${mode} scanned PDF text: ${reason}`);
          return { recognized: `skipped: ${reason}` };
        }

        // The scan has no text layer; Apple Vision's text lands in the document text.
        const excerpt = await eventually(
          () => query("saves.documentExcerpt", { id: ids[0] }),
          (value) => (value.text?.includes(word) ? value : null),
          "scanned PDF text recognised",
          OCR_TIMEOUT_MS,
        );
        assert.match(excerpt.text, /Montant à régler/);
        assert.match(excerpt.text, /142,37 €/);
        assert.ok(
          excerpt.text.indexOf("FACTURE") < excerpt.text.indexOf("Montant"),
          "lines in reading order",
        );

        // Keyword search finds the Save by a word only the scan's pixels hold.
        const found = await query("saves.searchFts", { q: word });
        assert.deepEqual(found.ids, ids);
        const accented = await query("saves.searchFts", { q: "électricité" });
        assert.ok(accented.ids.includes(ids[0]), JSON.stringify(accented));

        // The searchable copy is a second, derived file; the original stays first and unchanged.
        const save = await eventually(
          () => query("saves.get", { id: ids[0] }),
          (row) =>
            row?.files.some((file) => file.kind === SEARCHABLE_PDF_KIND)
              ? row
              : null,
          "searchable copy stored",
          OCR_TIMEOUT_MS,
        );
        assert.equal(save.files.length, 2, JSON.stringify(save.files));
        const [original, copy] = save.files;
        assert.notEqual(original.kind, SEARCHABLE_PDF_KIND);
        assert.match(original.path, /\.pdf$/i);
        assert.equal(original.sha256, scan.sha);
        assert.equal(copy.kind, SEARCHABLE_PDF_KIND);
        assert.equal(copy.path, SEARCHABLE_PDF_FILE);
        assert.notEqual(copy.sha256, original.sha256);
        assert.ok(copy.size > 0);

        return {
          recognized: true,
          readingOrder: true,
          searchFinds: true,
          accentsSearchable: true,
          searchableCopy: true,
          originalUntouched: true,
        };
      } finally {
        await purge(query, ids);
        await query("settings.setPrefs", { storage: prefs.storage });
      }
    },
  },
  {
    id: "settings.searchable-pdf-copies-off",
    queries: [
      "settings.getPrefs",
      "settings.setPrefs",
      "saves.importFiles",
      "saves.get",
      "saves.searchFts",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, nonce, mode } = controls;
      const word = scanWord("bracklewhistle", nonce);
      const prefs = await query("settings.getPrefs");
      const ids = [];
      try {
        await query("settings.setPrefs", {
          storage: { searchablePdfCopies: false },
        });
        const stored = await query("settings.getPrefs");
        assert.equal(stored.storage.searchablePdfCopies, false);
        const scan = await importScan(controls, `payslip-${nonce}.pdf`, [
          "PAYSLIP — NOVEMBER",
          "Net pay after deductions: 2,512.40 EUR",
          `Employer reference: ${word}`,
        ]);
        ids.push(...scan.ids);
        const reason = skipReason();
        if (reason) {
          const searched = await query("saves.searchFts", { q: word });
          assert.ok(Array.isArray(searched.ids));
          const save = await query("saves.get", { id: ids[0] });
          assert.equal(save.files.length, 1);
          console.log(`E2E_CASE_SKIPPED ${mode} PDF copies setting: ${reason}`);
          return { copyOff: `skipped: ${reason}` };
        }

        // The setting only governs the copy: the text is still recognised and searchable.
        const found = await eventually(
          () => query("saves.searchFts", { q: word }),
          (result) => (result.ids.includes(ids[0]) ? result : null),
          "scanned PDF found with copies off",
          OCR_TIMEOUT_MS,
        );
        assert.deepEqual(found.ids, ids);
        const save = await query("saves.get", { id: ids[0] });
        assert.deepEqual(
          save.files.map((file) => file.kind === SEARCHABLE_PDF_KIND),
          [false],
        );
        assert.equal(save.files[0].sha256, scan.sha);
        return { textRecognized: true, noCopy: true };
      } finally {
        await purge(query, ids);
        await query("settings.setPrefs", { storage: prefs.storage });
      }
    },
  },
  {
    id: "enrichment.photo-text-with-apple-vision",
    queries: [
      "settings.getPrefs",
      "settings.setPrefs",
      "saves.importFiles",
      "saves.get",
      "saves.searchFts",
      "saves.bulkEdit",
    ],
    async verify(controls) {
      const { query, nonce, mode, run } = controls;
      const word = scanWord("marrowlantern", nonce);
      const prefs = await query("settings.getPrefs");
      const ids = [];
      try {
        await query("settings.setPrefs", {
          ai: { enableOcr: true, mediaUnderstandingMode: "florence" },
        });
        const jpeg = await scanJpeg(run, [
          "Quittance de loyer — octobre",
          "Loyer charges comprises : 812,00 €",
          `Référence : ${word}`,
        ]);
        const path = await deviceFile(
          controls,
          `quittance-${nonce}.jpg`,
          jpeg,
          "image/jpeg",
        );
        const imported = await query("saves.importFiles", { paths: [path] });
        assert.equal(imported.ok, true, JSON.stringify(imported));
        ids.push(...imported.ids);
        const reason = skipReason();
        if (reason) {
          const save = await query("saves.get", { id: ids[0] });
          assert.notEqual(save.ocrModel, APPLE_VISION_OCR_MODEL);
          const searched = await query("saves.searchFts", { q: word });
          assert.ok(Array.isArray(searched.ids));
          console.log(`E2E_CASE_SKIPPED ${mode} photo text: ${reason}`);
          return { appleVision: `skipped: ${reason}` };
        }

        // The host reads the photo with Apple Vision; Florence is never needed.
        const save = await eventually(
          () => query("saves.get", { id: ids[0] }),
          (row) =>
            row?.ocrModel === APPLE_VISION_OCR_MODEL &&
            row.ocrText?.includes(word)
              ? row
              : null,
          "photo text read with Apple Vision",
          OCR_TIMEOUT_MS,
        );
        assert.match(save.ocrText, /812,00 €/);
        assert.match(save.ocrText, /Quittance de loyer/);
        const found = await eventually(
          () => query("saves.searchFts", { q: word }),
          (result) => (result.ids.includes(ids[0]) ? result : null),
          "photo found by its text",
          OCR_TIMEOUT_MS,
        );
        assert.deepEqual(found.ids, ids);
        return { appleVision: true, searchFinds: true };
      } finally {
        await purge(query, ids);
        await query("settings.setPrefs", { ai: prefs.ai });
      }
    },
  },
];
