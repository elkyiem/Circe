import type { Save } from "@pond/schema/db";
import { CAPTIONS_TRANSCRIPT_MODEL } from "@shared/derived-text";
import log from "electron-log/main.js";
import type { TransferOptions } from "../../../lib/download-transfer";
import { persistSave } from "../../persist-save";
import { getVideoDownloadPrefs } from "../../prefs";
import { binariesAvailable } from "../../refresh/binaries";
import type { fetchSiteCaptions } from "../site-captions-ytdlp";
import { captionsTranscript, planSiteTranscript } from "../site-transcript";
import type {
  SiteTranscriptSave,
  SiteTranscriptSkip,
} from "../site-transcript";
import { readSave } from "./apply";

export type SiteTranscriptOutcome =
  | SiteTranscriptSkip
  | "missing"
  | "no-ytdlp"
  | "no-captions"
  | "empty"
  | "failed"
  | "saved";

type SavedFor = SiteTranscriptSave & Pick<Save, "accountId" | "deletedAt">;

interface SiteTranscriptRuntime {
  readSave: (saveId: string) => Promise<SavedFor | null>;
  getVideoDownloadPrefs: typeof getVideoDownloadPrefs;
  ytdlpAvailable: () => boolean;
  fetchSiteCaptions: typeof fetchSiteCaptions;
  persistSave: typeof persistSave;
}

const defaultRuntime: SiteTranscriptRuntime = {
  readSave,
  getVideoDownloadPrefs,
  ytdlpAvailable: () => binariesAvailable().ytdlp !== null,
  fetchSiteCaptions: async (args) =>
    (await import("../site-captions-ytdlp")).fetchSiteCaptions(args),
  persistSave,
};

/**
 * Keeps a video's words when its file isn't downloaded: the site's captions
 * become the Save's searchable transcript. It runs inside `fetch_video_ytdlp`,
 * so the per-host slots and timeouts of video work apply, and it never
 * throws, so a missing caption never fails or retries a Save.
 */
export async function runSiteTranscript(
  saveId: string,
  ctx?: TransferOptions,
  runtime: SiteTranscriptRuntime = defaultRuntime,
): Promise<SiteTranscriptOutcome> {
  try {
    const save = await runtime.readSave(saveId);
    if (!save || save.deletedAt) return "missing";
    const plan = planSiteTranscript(
      save,
      await runtime.getVideoDownloadPrefs(save.source),
    );
    if (!plan.ok) return plan.reason;
    if (!runtime.ytdlpAvailable()) return "no-ytdlp";

    const args: Parameters<typeof fetchSiteCaptions>[0] = {
      url: plan.target,
      source: save.source,
      accountId: save.accountId,
    };
    if (ctx?.signal) args.signal = ctx.signal;
    const captions = await runtime.fetchSiteCaptions(args);
    if (!captions) return "no-captions";
    const transcript = captionsTranscript(captions.text);
    if (!transcript) return "empty";

    /** Whisper or a Download dialog transcript may have landed while yt-dlp ran. */
    const current = await runtime.readSave(saveId);
    if (!current || current.deletedAt) return "missing";
    if (current.transcript?.trim()) return "has-transcript";

    await runtime.persistSave(
      saveId,
      {
        transcript,
        transcriptModel: CAPTIONS_TRANSCRIPT_MODEL,
        /** The transcript feeds semantic search, so the text embedding is computed again. */
        embeddingModel: null,
      },
      { actorReason: "pipeline:site-transcript" },
    );
    log.info("[pond pipeline:site-transcript] saved", {
      saveId,
      track: captions.track,
      chars: transcript.length,
    });
    return "saved";
  } catch (error) {
    log.warn("[pond pipeline:site-transcript] failed", { saveId, error });
    return "failed";
  }
}
