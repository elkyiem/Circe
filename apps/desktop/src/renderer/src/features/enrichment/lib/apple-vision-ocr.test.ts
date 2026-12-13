import { PrefsSchema } from "@pond/schema";
import type { MediaUnderstandResult } from "@shared/query-contracts-system";
import { APPLE_VISION_OCR_MODEL } from "@shared/text-recognition";
import type { TextRecognitionResult } from "@shared/text-recognition";
import { describe, expect, it, vi } from "vitest";
import { isCurrentOcrModel, saveFilePathFromUrl } from "./apple-vision-ocr";
import { createMediaUnderstandingRouter } from "./media-understanding-router";

function ai(mode: "florence" | "gemma4") {
  return { ...PrefsSchema.parse({}).ai, mediaUnderstandingMode: mode };
}

/** Plain stand-ins for Florence and the host; spies only observe them. */
function setup(recognized: TextRecognitionResult) {
  const dependencies = {
    florenceModelVersion: () => "florence:v2",
    runFlorence: async () => "florence text",
    understandMedia: async (): Promise<MediaUnderstandResult> => ({
      ok: false,
      reason: "model_unavailable",
    }),
    recognizeText: async () => recognized,
  };
  const runFlorence = vi.spyOn(dependencies, "runFlorence");
  const recognizeText = vi.spyOn(dependencies, "recognizeText");
  return {
    router: createMediaUnderstandingRouter(dependencies),
    runFlorence,
    recognizeText,
  };
}

describe("Save file behind a media URL", () => {
  it("reads desktop and browser URLs and drops the cache buster", () => {
    expect(saveFilePathFromUrl("s1", "pond://s1/media-1.jpg?v=abc")).toBe(
      "media-1.jpg",
    );
    expect(
      saveFilePathFromUrl("s1", "/web/media/s1/Scans/lettre%20d%C3%A9c.png"),
    ).toBe("Scans/lettre déc.png");
    expect(saveFilePathFromUrl("s1", "pond://s2/media-1.jpg")).toBeNull();
    expect(saveFilePathFromUrl("s1", "https://example.test/a.png")).toBeNull();
    expect(saveFilePathFromUrl("s1", "pond://s1/")).toBeNull();
  });
});

describe("Apple Vision for Text in Images", () => {
  const input = {
    saveId: "s1",
    imageUrl: "pond://s1/letter.heic",
    task: "ocr" as const,
    prefs: ai("florence"),
  };

  it("uses the host's text and never loads Florence", async () => {
    const { router, runFlorence, recognizeText } = setup({
      ok: true,
      text: "Montant à régler : 142,37 €",
      model: APPLE_VISION_OCR_MODEL,
    });
    expect(await router.run(input)).toEqual({
      text: "Montant à régler : 142,37 €",
      model: APPLE_VISION_OCR_MODEL,
    });
    expect(recognizeText).toHaveBeenCalledWith("s1", "pond://s1/letter.heic");
    expect(runFlorence).not.toHaveBeenCalled();
  });

  it("keeps Florence where the host cannot read the picture", async () => {
    for (const reason of [
      "unavailable",
      "unsupported_media",
      "failed",
    ] as const) {
      const { router, runFlorence } = setup({ ok: false, reason });
      expect(await router.run(input)).toEqual({
        text: "florence text",
        model: "florence:v2",
      });
      expect(runFlorence).toHaveBeenCalledOnce();
    }
  });

  it("leaves captions and the Gemma mode alone", async () => {
    const { router, recognizeText } = setup({
      ok: true,
      text: "x",
      model: APPLE_VISION_OCR_MODEL,
    });
    await router.run({ ...input, task: "caption" });
    expect(recognizeText).not.toHaveBeenCalled();
  });

  it("counts Apple Vision text as current in Florence mode only", () => {
    expect(
      isCurrentOcrModel("florence:v2", ai("florence"), APPLE_VISION_OCR_MODEL),
    ).toBe(true);
    expect(
      isCurrentOcrModel("florence:v2", ai("florence"), "florence:v2"),
    ).toBe(true);
    expect(isCurrentOcrModel("florence:v2", ai("florence"), null)).toBe(false);
    expect(
      isCurrentOcrModel(
        "ollama/gemma4:e2b:ocr:v1",
        ai("gemma4"),
        APPLE_VISION_OCR_MODEL,
      ),
    ).toBe(false);
  });
});
