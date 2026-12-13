import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "@pond/schema/db";
import log from "electron-log/main.js";
import { binariesAvailable } from "../refresh/binaries";
import { writeNetscapeCookies } from "../refresh/cookies";
import { cookieAttempts } from "../refresh/yt-dlp-format";
import { pickSubtitleFiles } from "../refresh/yt-dlp-output";
import { runWithTimeout } from "../refresh/yt-dlp-process";
import { partitionForIngest } from "../sync/accounts";
import {
  CaptionInfoSchema,
  pickCaptionTrack,
  subLangsArg,
} from "./site-transcript";
import type { CaptionTrack } from "./site-transcript";

const STEP_TIMEOUT_MS = 60_000;

export interface SiteCaptions {
  text: string;
  track: CaptionTrack;
}

/** Info first, so only the one track in the spoken language is fetched, never the site's dozens of translations. */
function infoArgv(dir: string, url: string, cookies: string | null) {
  return [
    "--skip-download",
    "--no-playlist",
    "--no-warnings",
    "--socket-timeout",
    "30",
    "--write-info-json",
    ...(cookies ? ["--cookies", cookies] : []),
    "-o",
    join(dir, "%(id)s.%(ext)s"),
    url,
  ];
}

function trackArgv(
  dir: string,
  infoPath: string,
  track: CaptionTrack,
  ffmpeg: string | null,
  cookies: string | null,
) {
  return [
    "--load-info-json",
    infoPath,
    "--skip-download",
    "--no-warnings",
    "--socket-timeout",
    "30",
    track.automatic ? "--write-auto-subs" : "--write-subs",
    "--sub-langs",
    subLangsArg(track),
    "--sub-format",
    "vtt/srt/best",
    ...(ffmpeg ? ["--ffmpeg-location", ffmpeg, "--convert-subs", "vtt"] : []),
    ...(cookies ? ["--cookies", cookies] : []),
    "-o",
    join(dir, "%(id)s.%(ext)s"),
  ];
}

async function infoPathIn(dir: string): Promise<string | null> {
  const names = await readdir(dir).catch(() => []);
  const name = names.find((entry) => entry.endsWith(".info.json"));
  return name ? join(dir, name) : null;
}

async function readTrack(infoPath: string): Promise<CaptionTrack | null> {
  try {
    const info = CaptionInfoSchema.safeParse(
      JSON.parse(await readFile(infoPath, "utf8")),
    );
    return info.success ? pickCaptionTrack(info.data) : null;
  } catch {
    return null;
  }
}

/**
 * The site's own captions for a video link, without downloading the video.
 * Null whenever there is nothing to keep: no yt-dlp, no captions, a
 * failure, or an abort. It never installs yt-dlp, so a Library without it
 * pays nothing.
 */
export async function fetchSiteCaptions(args: {
  url: string;
  source: Source | null;
  accountId?: string | null;
  signal?: AbortSignal;
}): Promise<SiteCaptions | null> {
  const { ytdlp, ffmpeg } = binariesAvailable();
  if (!ytdlp) return null;

  const partition = args.source
    ? await partitionForIngest(args.source, args.accountId)
    : undefined;
  const cookies = await writeNetscapeCookies(partition);
  let dir: string | null = null;
  try {
    for (const withCookies of cookieAttempts(args.source, cookies.count)) {
      if (args.signal?.aborted) return null;
      if (dir) await rm(dir, { recursive: true, force: true });
      dir = await mkdtemp(join(tmpdir(), "pond-site-captions-"));
      const jar = withCookies ? cookies.path : null;
      const info = await runWithTimeout(
        ytdlp,
        infoArgv(dir, args.url, jar),
        STEP_TIMEOUT_MS,
        args.signal,
      );
      const infoPath = await infoPathIn(dir);
      if (!infoPath) {
        log.info(
          "[pond site-captions] no info",
          args.url,
          info.code,
          info.stderr.slice(-300),
        );
        continue;
      }
      const track = await readTrack(infoPath);
      if (!track) {
        log.info("[pond site-captions] no caption track", args.url);
        return null;
      }
      const subs = join(dir, "subs");
      const fetched = await runWithTimeout(
        ytdlp,
        trackArgv(subs, infoPath, track, ffmpeg, jar),
        STEP_TIMEOUT_MS,
        args.signal,
      );
      const subtitle = (await pickSubtitleFiles(subs).catch(() => []))[0];
      if (!subtitle) {
        log.info(
          "[pond site-captions] track not fetched",
          args.url,
          track,
          fetched.code,
          fetched.stderr.slice(-300),
        );
        return null;
      }
      return { text: await readFile(subtitle.path, "utf8"), track };
    }
  } catch (error) {
    log.warn("[pond site-captions] failed", args.url, error);
  } finally {
    await cookies.cleanup();
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
  return null;
}
