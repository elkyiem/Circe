import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import log from "electron-log/main.js";
import {
  SEARCHABLE_PDF_FILE,
  SEARCHABLE_PDF_KIND,
} from "../../../shared/save-file-names";
import { createOcrHelper, ocrDocumentText } from "../ocr/ocr-helper";
import { getPrefs } from "../prefs";
import type { PdfOcrDeps, RecognizedPdf } from "./pdf-ocr";

const ACTOR = "document-text:searchable-copy";

/**
 * Circé: wires the document text worker to `pond-ocr`. Copies are written to a scratch folder
 * and moved into the Save with the regular file write, so the Save's own files are never
 * touched by the helper.
 */
export function createPdfOcrRuntime(
  binary: string,
  signal: () => AbortSignal,
): PdfOcrDeps {
  const helper = createOcrHelper(binary);
  return {
    async recognize(path, { pages, copy }): Promise<RecognizedPdf> {
      const scratch = copy ? await mkdtemp(join(tmpdir(), "pond-ocr-")) : null;
      const cleanup = async () => {
        if (scratch) await rm(scratch, { recursive: true, force: true });
      };
      try {
        if (scratch) {
          const copyPath = join(scratch, SEARCHABLE_PDF_FILE);
          const document = await helper.searchable(path, copyPath, {
            pages,
            signal: signal(),
          });
          return { text: ocrDocumentText(document), copyPath, cleanup };
        }
        const document = await helper.recognize(path, {
          pages,
          signal: signal(),
        });
        return { text: ocrDocumentText(document), copyPath: null, cleanup };
      } catch (error) {
        await cleanup();
        throw error;
      }
    },
    async searchableCopies() {
      return (await getPrefs()).storage.searchablePdfCopies;
    },
    async storeCopy(saveId, copyPath) {
      const { persistSave } = await import("../persist-save");
      await persistSave(
        saveId,
        {},
        {
          actorReason: ACTOR,
          newFiles: [
            {
              kind: SEARCHABLE_PDF_KIND,
              filename: SEARCHABLE_PDF_FILE,
              sourcePath: copyPath,
              mimeType: "application/pdf",
            },
          ],
          replaceFilesWithKind: SEARCHABLE_PDF_KIND,
        },
      );
    },
    async dropCopy(saveId) {
      const { persistSave } = await import("../persist-save");
      await persistSave(
        saveId,
        {},
        { actorReason: ACTOR, replaceFilesWithKind: SEARCHABLE_PDF_KIND },
      );
    },
    warn: (message, error) => log.warn(message, error),
  };
}
