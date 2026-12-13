import { classifyLibraryFile } from "@shared/file-format";
import {
  embedDocument,
  embedModelVersion,
  saveEmbeddingText,
} from "@/features/enrichment/lib/embeddings";
import { setEmbedding } from "@/features/enrichment/state/embedding-store";
import type { Save } from "@/features/saves/types";
import { getPrefsSnapshot } from "@/shared/state/prefs";
import type { Enricher } from "../types";

/** Circé: an archived web page carries document text too, read from its WARC. */
function hasDocumentText(save: Save): boolean {
  return (save.files ?? []).some(
    (file) =>
      classifyLibraryFile(file.path, file.mimeType).previewKind === "pdf" ||
      (file.kind === "archive" && file.path.endsWith(".warc.gz")),
  );
}

/** A PDF's or archived page's text is read in the main process, so its start is fetched and embedded with the Save's other text. */
async function documentExcerpt(save: Save): Promise<string | null> {
  if (!hasDocumentText(save)) return null;
  const { text } = await window.pond.query("saves.documentExcerpt", {
    id: save.id,
  });
  return text;
}

export const textEmbeddingEnricher: Enricher = {
  id: "textEmbedding",
  dependsOn: ["caption", "ocr", "transcript"],
  enabled: () => getPrefsSnapshot()?.ai?.semanticSearch === true,
  eligible(save: Save) {
    if (save.status !== "complete" || save.deletedAt !== null) {
      return false;
    }
    if (!save.title?.trim() && !saveEmbeddingText(save)) {
      return false;
    }
    return save.embeddingModel !== embedModelVersion();
  },
  async run(save: Save) {
    const text = saveEmbeddingText({
      ...save,
      documentText: await documentExcerpt(save),
    });
    if (!save.title?.trim() && !text) return null;
    const vec = await embedDocument(save.title, text);
    const model = embedModelVersion();
    await setEmbedding(save.id, vec, model);
    return { optimistic: { embeddingModel: model } };
  },
};
