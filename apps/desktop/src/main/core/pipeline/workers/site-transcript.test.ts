import { DEFAULT_VIDEO_DOWNLOAD } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import { describe, expect, it } from "vitest";
import type { persistSave as persistSaveImpl } from "../../persist-save";
import type { fetchSiteCaptions as fetchSiteCaptionsImpl } from "../site-captions-ytdlp";
import { runSiteTranscript } from "./site-transcript";

type StoredSave = Pick<
  Save,
  | "source"
  | "url"
  | "mediaType"
  | "rawJson"
  | "transcript"
  | "accountId"
  | "deletedAt"
>;

const save: StoredSave = {
  source: "youtube",
  url: "https://www.youtube.com/watch?v=abc",
  mediaType: "video",
  transcript: null,
  accountId: "account-1",
  deletedAt: null,
  rawJson: storedAsRawJson({
    capture: {
      media: [{ type: "video", url: "https://www.youtube.com/watch?v=abc" }],
    },
  }),
};

const VTT = "WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nWhat was said\n";

type Captions = Awaited<ReturnType<typeof fetchSiteCaptionsImpl>>;

function setup(
  options: {
    saves?: Array<StoredSave | null>;
    saveTranscripts?: boolean;
    ytdlp?: boolean;
    captions?: Captions | Error;
  } = {},
) {
  const reads = [...(options.saves ?? [save, save])];
  const fetches: Array<Parameters<typeof fetchSiteCaptionsImpl>[0]> = [];
  const persisted: Array<Parameters<typeof persistSaveImpl>> = [];
  const runtime = {
    readSave: async () => (reads.length > 1 ? reads.shift() : reads[0]) ?? null,
    getVideoDownloadPrefs: async () => ({
      ...DEFAULT_VIDEO_DOWNLOAD,
      saveTranscripts: options.saveTranscripts ?? true,
    }),
    ytdlpAvailable: () => options.ytdlp ?? true,
    fetchSiteCaptions: async (
      args: Parameters<typeof fetchSiteCaptionsImpl>[0],
    ): Promise<Captions> => {
      fetches.push(args);
      if (options.captions instanceof Error) throw options.captions;
      return options.captions === undefined
        ? { text: VTT, track: { lang: "en-orig", automatic: true } }
        : options.captions;
    },
    persistSave: async (...args: Parameters<typeof persistSaveImpl>) => {
      persisted.push(args);
      return null;
    },
  };
  return { runtime, fetches, persisted };
}

describe("runSiteTranscript", () => {
  it("keeps the site's captions as the searchable transcript, without the video", async () => {
    const { runtime, fetches, persisted } = setup();
    const controller = new AbortController();

    await expect(
      runSiteTranscript("yt1", { signal: controller.signal }, runtime),
    ).resolves.toBe("saved");
    expect(fetches).toEqual([
      {
        url: "https://www.youtube.com/watch?v=abc",
        source: "youtube",
        accountId: "account-1",
        signal: controller.signal,
      },
    ]);
    expect(persisted).toEqual([
      [
        "yt1",
        {
          transcript: "0:02 What was said",
          transcriptModel: "captions",
          embeddingModel: null,
        },
        { actorReason: "pipeline:site-transcript" },
      ],
    ]);
    /** A transcript is a field, not a file: no video, subtitle, or text file joins the Save. */
    expect(persisted[0]?.[2]).not.toHaveProperty("newFiles");
  });

  it("does nothing when Save Transcripts is off", async () => {
    const { runtime, fetches } = setup({ saveTranscripts: false });
    await expect(runSiteTranscript("yt1", undefined, runtime)).resolves.toBe(
      "off",
    );
    expect(fetches).toEqual([]);
  });

  it("skips quietly when yt-dlp isn't installed", async () => {
    const { runtime, fetches, persisted } = setup({ ytdlp: false });
    await expect(runSiteTranscript("yt1", undefined, runtime)).resolves.toBe(
      "no-ytdlp",
    );
    expect(fetches).toEqual([]);
    expect(persisted).toEqual([]);
  });

  it("skips a video with no captions", async () => {
    const { runtime, persisted } = setup({ captions: null });
    await expect(runSiteTranscript("yt1", undefined, runtime)).resolves.toBe(
      "no-captions",
    );
    expect(persisted).toEqual([]);
  });

  it("skips captions with no cues", async () => {
    const { runtime, persisted } = setup({
      captions: { text: "WEBVTT\n", track: { lang: "en", automatic: false } },
    });
    await expect(runSiteTranscript("yt1", undefined, runtime)).resolves.toBe(
      "empty",
    );
    expect(persisted).toEqual([]);
  });

  it("leaves a Save that already has a transcript", async () => {
    const { runtime, fetches } = setup({
      saves: [{ ...save, transcript: "0:00 From Whisper" }],
    });
    await expect(runSiteTranscript("yt1", undefined, runtime)).resolves.toBe(
      "has-transcript",
    );
    expect(fetches).toEqual([]);
  });

  it("never overwrites a transcript that landed while yt-dlp ran", async () => {
    const { runtime, persisted } = setup({
      saves: [save, { ...save, transcript: "0:00 Downloaded meanwhile" }],
    });
    await expect(runSiteTranscript("yt1", undefined, runtime)).resolves.toBe(
      "has-transcript",
    );
    expect(persisted).toEqual([]);
  });

  it("skips a Save that is gone or in the Trash", async () => {
    expect(
      await runSiteTranscript("x", undefined, setup({ saves: [null] }).runtime),
    ).toBe("missing");
    expect(
      await runSiteTranscript(
        "x",
        undefined,
        setup({ saves: [{ ...save, deletedAt: new Date() }] }).runtime,
      ),
    ).toBe("missing");
  });

  it("never throws, so captions can't fail or retry a Save", async () => {
    const { runtime, persisted } = setup({ captions: new Error("boom") });
    await expect(runSiteTranscript("yt1", undefined, runtime)).resolves.toBe(
      "failed",
    );
    expect(persisted).toEqual([]);
  });
});
