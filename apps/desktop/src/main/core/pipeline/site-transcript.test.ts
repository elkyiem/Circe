import { DEFAULT_VIDEO_DOWNLOAD } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  CaptionInfoSchema,
  captionsTranscript,
  pickCaptionTrack,
  planSiteTranscript,
  sourceHasSiteCaptions,
  subLangsArg,
} from "./site-transcript";
import type { SiteTranscriptSave } from "./site-transcript";

const youtubeSave: SiteTranscriptSave = {
  source: "youtube",
  url: "https://www.youtube.com/watch?v=abc",
  mediaType: "video",
  transcript: null,
  rawJson: storedAsRawJson({
    capture: {
      media: [{ type: "video", url: "https://www.youtube.com/watch?v=abc" }],
    },
  }),
};

const on = { saveTranscripts: true };

/** yt-dlp lists each track as an array of formats; one format is enough for a fixture. */
const track = [{ ext: "vtt", url: "https://example.test/captions.vtt" }];

function info(fixture: z.input<typeof CaptionInfoSchema>) {
  return CaptionInfoSchema.parse(fixture);
}

describe("planSiteTranscript", () => {
  it("defaults on and reads captions from the video link", () => {
    expect(DEFAULT_VIDEO_DOWNLOAD.saveTranscripts).toBe(true);
    expect(planSiteTranscript(youtubeSave, DEFAULT_VIDEO_DOWNLOAD)).toEqual({
      ok: true,
      target: "https://www.youtube.com/watch?v=abc",
    });
  });

  it("does nothing when Save Transcripts is off", () => {
    expect(planSiteTranscript(youtubeSave, { saveTranscripts: false })).toEqual(
      { ok: false, reason: "off" },
    );
  });

  it("keeps a transcript the Save already has", () => {
    expect(
      planSiteTranscript({ ...youtubeSave, transcript: "0:00 Hello" }, on),
    ).toEqual({ ok: false, reason: "has-transcript" });
    expect(
      planSiteTranscript({ ...youtubeSave, transcript: "  " }, on).ok,
    ).toBe(true);
  });

  it("skips Sources whose videos never carry captions", () => {
    for (const source of ["twitter", "instagram", "threads", "web"] as const) {
      expect(planSiteTranscript({ ...youtubeSave, source }, on)).toEqual({
        ok: false,
        reason: "no-captions-source",
      });
    }
  });

  it("skips a post with no video", () => {
    const photo: SiteTranscriptSave = {
      ...youtubeSave,
      source: "arena",
      mediaType: "image",
      rawJson: storedAsRawJson({
        capture: { media: [{ type: "image", url: "https://a.test/1.jpg" }] },
      }),
    };
    expect(planSiteTranscript(photo, on)).toEqual({
      ok: false,
      reason: "not-video",
    });
  });

  it("reads an embedded video from its upstream link", () => {
    const embed: SiteTranscriptSave = {
      ...youtubeSave,
      source: "arena",
      url: "https://www.are.na/block/1",
      rawJson: storedAsRawJson({
        capture: {
          media: [{ type: "video", url: "https://youtu.be/xyz" }],
          upstream: { url: "https://youtu.be/xyz", host: "youtu.be" },
        },
      }),
    };
    expect(planSiteTranscript(embed, on)).toEqual({
      ok: true,
      target: "https://youtu.be/xyz",
    });
  });
});

describe("sourceHasSiteCaptions", () => {
  it("follows the Source registry's subtitle support", () => {
    expect(sourceHasSiteCaptions("youtube")).toBe(true);
    expect(sourceHasSiteCaptions("vimeo")).toBe(true);
    expect(sourceHasSiteCaptions("tiktok")).toBe(true);
    expect(sourceHasSiteCaptions("reddit")).toBe(false);
    expect(sourceHasSiteCaptions("local")).toBe(false);
  });
});

describe("pickCaptionTrack", () => {
  it("prefers human captions in the video's language over recognition", () => {
    expect(
      pickCaptionTrack(
        info({
          language: "fr",
          subtitles: { en: track, "fr-FR": track },
          automatic_captions: { "fr-orig": track, fr: track, en: track },
        }),
      ),
    ).toEqual({ lang: "fr-FR", automatic: false });
  });

  it("takes the site's recognition of the spoken language over a translation", () => {
    expect(
      pickCaptionTrack(
        info({
          language: "de",
          subtitles: { en: track },
          automatic_captions: { en: track, de: track, "de-orig": track },
        }),
      ),
    ).toEqual({ lang: "de-orig", automatic: true });
  });

  it("learns the spoken language from the -orig track when the video has none", () => {
    expect(
      pickCaptionTrack(
        info({
          language: null,
          subtitles: { en: track, es: track },
          automatic_captions: { es: track, "es-orig": track, en: track },
        }),
      ),
    ).toEqual({ lang: "es", automatic: false });
  });

  it("falls back to the only human track, then English, then the first", () => {
    expect(pickCaptionTrack(info({ subtitles: { ja: track } }))).toEqual({
      lang: "ja",
      automatic: false,
    });
    expect(
      pickCaptionTrack(info({ subtitles: { de: track, "en-GB": track } })),
    ).toEqual({ lang: "en-GB", automatic: false });
    expect(
      pickCaptionTrack(info({ subtitles: { de: track, it: track } })),
    ).toEqual({ lang: "de", automatic: false });
  });

  it("uses a lone recognition track from a site that lists one", () => {
    expect(
      pickCaptionTrack(
        info({ language: "pt", automatic_captions: { "eng-US": track } }),
      ),
    ).toEqual({ lang: "eng-US", automatic: true });
  });

  it("ignores live chat replays and empty tracks", () => {
    expect(
      pickCaptionTrack(
        info({
          language: "en",
          subtitles: { live_chat: track, en: [] },
          automatic_captions: {},
        }),
      ),
    ).toBeNull();
  });

  it("returns null when the video has no captions at all", () => {
    expect(pickCaptionTrack(info({}))).toBeNull();
    expect(
      pickCaptionTrack(info({ subtitles: null, automatic_captions: null })),
    ).toBeNull();
  });

  it("survives malformed track lists", () => {
    expect(
      pickCaptionTrack(
        CaptionInfoSchema.parse({
          language: 4,
          subtitles: "nope",
          automatic_captions: { en: "nope", "en-orig": track },
        }),
      ),
    ).toEqual({ lang: "en-orig", automatic: true });
  });
});

describe("subLangsArg", () => {
  it("matches the track key literally", () => {
    expect(subLangsArg({ lang: "en-orig", automatic: true })).toBe("en-orig");
    expect(subLangsArg({ lang: "zh-Hans.x", automatic: false })).toBe(
      String.raw`zh-Hans\.x`,
    );
  });
});

describe("captionsTranscript", () => {
  it("turns rolling WebVTT captions into timestamped paragraphs", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:00:01.000 --> 00:00:03.000",
      "<c>Hello</c> there",
      "",
      "00:00:03.000 --> 00:00:05.000",
      "Hello there",
      "general &amp; friends",
      "",
      "00:00:40.000 --> 00:00:42.000",
      "Second part",
      "",
    ].join("\n");
    expect(captionsTranscript(vtt)).toBe(
      "0:01 Hello there general & friends\n\n0:40 Second part",
    );
  });

  it("is empty for a file with no cues", () => {
    expect(captionsTranscript("WEBVTT\n\nNOTE nothing here\n")).toBe("");
  });
});
