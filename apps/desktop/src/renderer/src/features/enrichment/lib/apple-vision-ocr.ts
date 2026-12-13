import type { Prefs } from "@pond/schema/db";
import { APPLE_VISION_OCR_MODEL } from "@shared/text-recognition";
import type { TextRecognitionResult } from "@shared/text-recognition";

/**
 * Circé: the Save file behind a media URL, so the host reads the same picture Florence would.
 * Desktop URLs are `pond://<save>/<path>`, browser URLs `/web/media/<save>/<path>`.
 */
export function saveFilePathFromUrl(
  saveId: string,
  url: string,
): string | null {
  const bare = url.split(/[?#]/, 1)[0] ?? "";
  const prefixes = [
    `pond://${saveId}/`,
    `pond://${encodeURIComponent(saveId)}/`,
    `/web/media/${encodeURIComponent(saveId)}/`,
  ];
  const prefix = prefixes.find((candidate) => bare.startsWith(candidate));
  if (!prefix) return null;
  try {
    const path = bare
      .slice(prefix.length)
      .split("/")
      .map((part) => decodeURIComponent(part))
      .join("/");
    return path || null;
  } catch {
    return null;
  }
}

/** Asks the host to read the picture with Apple Vision; a host that cannot answers `unavailable`. */
export async function recognizeOnHost(
  saveId: string,
  imageUrl: string,
): Promise<TextRecognitionResult> {
  const path = saveFilePathFromUrl(saveId, imageUrl);
  if (!path) return { ok: false, reason: "out_of_range" };
  try {
    return await window.pond.query("saves.recognizeText", { saveId, path });
  } catch {
    /** An older host without the query, or a closed owner: Florence still reads the picture. */
    return { ok: false, reason: "unavailable" };
  }
}

/** In Florence mode, text Apple Vision read is as current as Florence's, so it is not read again. */
export function isCurrentOcrModel(
  primaryModel: string,
  prefs: Prefs["ai"],
  model: string | null | undefined,
): boolean {
  if (model === primaryModel) return true;
  return (
    prefs.mediaUnderstandingMode !== "gemma4" &&
    model === APPLE_VISION_OCR_MODEL
  );
}
