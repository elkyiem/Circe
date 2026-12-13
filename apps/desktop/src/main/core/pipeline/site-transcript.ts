import type { Save, Source, VideoDownloadSettings } from "@pond/schema/db";
import { descriptorFor, EXTERNAL_SOURCE_IDS } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import type { DownloadRange } from "@shared/downloader-contracts";
import { z } from "zod";
import {
  cuesToTranscript,
  parseCaptions,
} from "../refresh/captions-transcript";
import { countCaptureVideos, resolveYtDlpTarget } from "./specs";

/** Marks a transcript read from the site's captions; the Whisper enricher leaves these alone. */
export const CAPTIONS_TRANSCRIPT_MODEL = "captions";

/** Timestamped paragraphs from a WebVTT or SRT file, the same text the Download dialog's transcript mode keeps. */
export function captionsTranscript(
  text: string,
  range: DownloadRange | null = null,
): string {
  return cuesToTranscript(parseCaptions(text), range);
}

export type SiteTranscriptSave = Pick<
  Save,
  "source" | "url" | "mediaType" | "rawJson" | "transcript"
>;

export type SiteTranscriptSkip =
  | "off"
  | "has-transcript"
  | "no-captions-source"
  | "not-video"
  | "no-link";

export type SiteTranscriptPlan =
  | { ok: true; target: string }
  | { ok: false; reason: SiteTranscriptSkip };

const EXTERNAL_SOURCES: ReadonlySet<string> = new Set(EXTERNAL_SOURCE_IDS);

function isExternalSource(source: Source): source is ExternalSource {
  return EXTERNAL_SOURCES.has(source);
}

/** The Source registry already lists where yt-dlp finds subtitles, so the same list gates captions. */
export function sourceHasSiteCaptions(source: Source): boolean {
  if (!isExternalSource(source)) return false;
  const video = descriptorFor(source).downloads.video;
  return (
    video !== undefined &&
    video.path !== "direct" &&
    video.extras.includes("subtitles")
  );
}

/** Whether a Save's captions are worth one yt-dlp call, and which link to read them from. */
export function planSiteTranscript(
  save: SiteTranscriptSave,
  prefs: Pick<VideoDownloadSettings, "saveTranscripts">,
): SiteTranscriptPlan {
  if (!prefs.saveTranscripts) return { ok: false, reason: "off" };
  if (save.transcript?.trim()) return { ok: false, reason: "has-transcript" };
  if (!sourceHasSiteCaptions(save.source)) {
    return { ok: false, reason: "no-captions-source" };
  }
  if (countCaptureVideos(save.rawJson) === 0 && save.mediaType !== "video") {
    return { ok: false, reason: "not-video" };
  }
  const target = resolveYtDlpTarget(save);
  if (!target) return { ok: false, reason: "no-link" };
  return { ok: true, target };
}

const TrackListSchema = z
  .record(z.string(), z.array(z.unknown()).catch([]))
  .nullish()
  .catch(null);

/** Only the keys matter: the language, and which caption tracks exist. */
export const CaptionInfoSchema = z.object({
  language: z.string().nullish().catch(null),
  subtitles: TrackListSchema,
  automatic_captions: TrackListSchema,
});

export interface CaptionTrack {
  /** The exact key yt-dlp lists, passed back to `--sub-langs`. */
  lang: string;
  automatic: boolean;
}

/** Live chat replays are listed as a subtitle track but hold no speech. */
const NOT_SPEECH = new Set(["live_chat"]);

function trackKeys(tracks: z.infer<typeof TrackListSchema>): Array<string> {
  if (!tracks) return [];
  return Object.entries(tracks)
    .filter(([key, formats]) => formats.length > 0 && !NOT_SPEECH.has(key))
    .map(([key]) => key);
}

function baseLang(key: string | null | undefined): string | null {
  const base = key?.split(/[-_]/)[0]?.trim().toLowerCase();
  return base ? base : null;
}

const ORIGINAL_SUFFIX = "-orig";

function preferEnglish(keys: Array<string>): string | undefined {
  return keys.find((key) => baseLang(key) === "en") ?? keys[0];
}

/**
 * Human captions in the spoken language first, then the site's speech
 * recognition in that language. Without a language match a single track is
 * taken as is, then English, then the first one listed. YouTube marks its
 * recognition of the spoken language with `-orig`, which names the language
 * when the video doesn't.
 */
export function pickCaptionTrack(
  info: z.infer<typeof CaptionInfoSchema>,
): CaptionTrack | null {
  const manual = trackKeys(info.subtitles);
  const automatic = trackKeys(info.automatic_captions);
  const original = automatic.find((key) => key.endsWith(ORIGINAL_SUFFIX));
  const spoken =
    baseLang(info.language) ??
    (original ? baseLang(original.slice(0, -ORIGINAL_SUFFIX.length)) : null);

  if (spoken) {
    const exact = info.language?.toLowerCase();
    const human =
      manual.find((key) => key.toLowerCase() === exact) ??
      manual.find((key) => baseLang(key) === spoken);
    if (human) return { lang: human, automatic: false };
    const recognized =
      automatic.find((key) => key === `${spoken}${ORIGINAL_SUFFIX}`) ??
      automatic.find((key) => key.toLowerCase() === spoken) ??
      automatic.find((key) => baseLang(key) === spoken);
    if (recognized) return { lang: recognized, automatic: true };
  }

  const human = manual.length === 1 ? manual[0] : preferEnglish(manual);
  if (human) return { lang: human, automatic: false };
  const recognized =
    original ??
    (automatic.length === 1 ? automatic[0] : preferEnglish(automatic));
  if (recognized) return { lang: recognized, automatic: true };
  return null;
}

/** `--sub-langs` reads each entry as a regular expression, so a track key is matched literally. */
export function subLangsArg(track: CaptionTrack): string {
  return track.lang.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);
}
