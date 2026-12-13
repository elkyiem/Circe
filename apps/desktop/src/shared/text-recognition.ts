import { z } from "zod";

/**
 * Circé: "Text in Images" reads photos with Apple Vision on the Mac host (`pond-ocr`) and only
 * falls back to the Florence model when the helper is missing. The stamp goes in `ocrModel`.
 */
export const APPLE_VISION_OCR_MODEL = "apple-vision/ocr:v1";

export const TextRecognitionInputSchema = z.strictObject({
  saveId: z.string().min(1),
  /** The Save file the enricher would read, as listed in the Save's files. */
  path: z.string().min(1).max(1024),
});

export type TextRecognitionInput = z.infer<typeof TextRecognitionInputSchema>;

/**
 * `unavailable` means this host cannot recognise text at all (not a Mac, or no helper), so
 * the caller uses its own model. The other failures are about this one file.
 */
export type TextRecognitionFailure =
  | "unavailable"
  | "not_found"
  | "no_files"
  | "out_of_range"
  | "missing"
  | "auxiliary_file"
  | "unsafe_path"
  | "unsupported_media"
  | "too_large"
  | "aborted"
  | "failed";

export type TextRecognitionResult =
  | { ok: true; text: string; model: string }
  | { ok: false; reason: TextRecognitionFailure };

export interface TextRecognitionQueryInputs {
  "saves.recognizeText": TextRecognitionInput;
}

export interface TextRecognitionQueryResults {
  "saves.recognizeText": TextRecognitionResult;
}
