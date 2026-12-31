import { RawImage } from "@huggingface/transformers";
import { DEFAULT_PREFS } from "@pond/schema";
import { WebInferenceSchema } from "@shared/enrichment-contracts";
import { expect, it } from "vitest";
import { installBrowserAdapter } from "@/browser/adapter";
import { inferEmbedTexts, inferFrames } from "./inference-client";

it("batches a large browser vocabulary on the host and preserves result order", async () => {
  const original = window.pond;
  const batches: Array<Array<string>> = [];
  const host = async (path: string, init?: RequestInit) => {
    if (path === "/web/capabilities")
      return Response.json({ host: { platform: "darwin" } });
    if (path === "/web/history")
      return Response.json({ revision: 0, canUndo: false, canRedo: false });
    const request = JSON.parse(String(init?.body));
    if (request.name === "settings.getPrefs")
      return Response.json(DEFAULT_PREFS);
    if (path !== "/web/inference") throw new Error("Unexpected query");
    const input = WebInferenceSchema.parse(request);
    if (input.op !== "embedTexts") throw new Error("Unexpected inference");
    batches.push(input.texts);
    return Response.json(input.texts.map((text) => [Number(text)]));
  };
  try {
    await installBrowserAdapter("vocabulary-test", {
      fetch: async (input, init) => host(String(input), init),
      events: () => ({
        addEventListener: () => {},
        removeEventListener: () => {},
        close: () => {},
        onerror: null,
      }),
      notifications: undefined,
    });
    const result = await inferEmbedTexts(
      Array.from({ length: 137 }, (_, i) => String(i)),
    );
    expect(batches.map((batch) => batch.length)).toEqual([64, 64, 9]);
    expect(result.map((vector) => vector[0])).toEqual(
      Array.from({ length: 137 }, (_, i) => i),
    );
  } finally {
    window.dispatchEvent(new Event("pagehide"));
    window.pond = original;
    delete document.documentElement.dataset.runtime;
    delete document.documentElement.dataset.hostPlatform;
  }
});

it("prepares a picture for the model outside the enrichment owner", async () => {
  const pixels = new Uint8ClampedArray(96 * 96 * 3).fill(128);
  const [frame] = await inferFrames([new RawImage(pixels, 96, 96, 3)], "image");
  expect(frame?.pixels.length).toBeGreaterThan(0);
  expect(frame?.positions.length).toBeGreaterThan(0);
});
