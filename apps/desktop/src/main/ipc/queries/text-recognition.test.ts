import { describe, expect, it, vi } from "vitest";
import { APPLE_VISION_OCR_MODEL } from "../../../shared/text-recognition";
import { OcrError } from "../../core/ocr/ocr-helper";
import type { OcrHelper } from "../../core/ocr/ocr-helper";
import { createTextRecognitionQueries } from "./text-recognition";

const FILES = [
  { kind: "avatar", path: "avatar.png" },
  { kind: "image", path: "letter.HEIC" },
];

function setup(
  recognize: OcrHelper["recognize"] = async () => ({
    version: 1,
    ok: true,
    kind: "image",
    pageCount: 1,
    pages: [
      { index: 0, width: 10, height: 10, text: "Net pay 2,512.40", lines: [] },
    ],
  }),
  options: { helper?: boolean; size?: number } = {},
) {
  const helper: OcrHelper = {
    recognize,
    searchable: async () => {
      throw new Error("Photos get no searchable copy.");
    },
  };
  const recognizeSpy = vi.spyOn(helper, "recognize");
  const picked: Array<number> = [];
  const queries = createTextRecognitionQueries({
    helper: () => (options.helper === false ? null : helper),
    resolvePickedSaveFilePath: async (_id, pick) => {
      const index = pick(FILES);
      picked.push(index);
      const file = FILES[index];
      return file
        ? { ok: true, path: `/Library/save/${file.path}` }
        : { ok: false, reason: "out_of_range" };
    },
    size: async () => options.size ?? 1000,
  });
  return {
    run: queries["saves.recognizeText"],
    recognize: recognizeSpy,
    picked,
  };
}

describe("saves.recognizeText", () => {
  it("reads the picture the enricher named with Apple Vision", async () => {
    const { run, recognize, picked } = setup();
    expect(await run({ saveId: "s1", path: "letter.HEIC" })).toEqual({
      ok: true,
      text: "Net pay 2,512.40",
      model: APPLE_VISION_OCR_MODEL,
    });
    expect(picked).toEqual([1]);
    expect(recognize).toHaveBeenCalledWith(
      "/Library/save/letter.HEIC",
      expect.objectContaining({ maxPages: 20, timeoutMs: 60_000 }),
    );
  });

  it("answers unavailable where the helper is missing, so Florence reads it", async () => {
    const { run, recognize } = setup(undefined, { helper: false });
    expect(await run({ saveId: "s1", path: "letter.HEIC" })).toEqual({
      ok: false,
      reason: "unavailable",
    });
    expect(recognize).not.toHaveBeenCalled();
  });

  it("refuses files that are not the Save's or not a picture ImageIO reads", async () => {
    const { run, recognize } = setup();
    expect(await run({ saveId: "s1", path: "../other/secret.png" })).toEqual({
      ok: false,
      reason: "out_of_range",
    });
    FILES.push({ kind: "image", path: "anim.gif" });
    expect(await run({ saveId: "s1", path: "anim.gif" })).toEqual({
      ok: false,
      reason: "unsupported_media",
    });
    FILES.pop();
    expect(recognize).not.toHaveBeenCalled();
  });

  it("skips huge files and maps the helper's failures", async () => {
    expect(
      await setup(undefined, { size: 200 * 1024 * 1024 }).run({
        saveId: "s1",
        path: "letter.HEIC",
      }),
    ).toEqual({ ok: false, reason: "too_large" });
    const failing = (error: OcrError) =>
      setup(async () => {
        throw error;
      }).run({ saveId: "s1", path: "letter.HEIC" });
    expect(await failing(new OcrError("unsupported", "x"))).toEqual({
      ok: false,
      reason: "unsupported_media",
    });
    expect(await failing(new OcrError("timeout", "x"))).toEqual({
      ok: false,
      reason: "failed",
    });
    expect(await failing(new OcrError("aborted", "x"))).toEqual({
      ok: false,
      reason: "aborted",
    });
  });
});
