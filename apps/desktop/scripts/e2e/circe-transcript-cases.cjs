const assert = require("node:assert/strict");
const { eventually, purge } = require("./fixtures.cjs");
const { createNavigation } = require("./navigation.cjs");

const VIDEOS_READY =
  "document.body.innerText.includes('Save Transcripts') && document.body.innerText.includes('Download Videos Automatically')";

/** The switch a settings row labels with its title. */
function switchFor(title) {
  return `Array.from(document.querySelectorAll('[role=switch][aria-labelledby]')).find((node) => document.getElementById(node.getAttribute('aria-labelledby'))?.textContent.trim() === ${JSON.stringify(title)})`;
}

/** The heading of the settings group a row sits in. */
function groupOf(title) {
  return `(() => { let node = Array.from(document.querySelectorAll('h3')).find((h) => h.textContent.trim() === ${JSON.stringify(title)}); while (node && !node.querySelector('h2')) node = node.parentElement; return node?.querySelector('h2')?.textContent.trim() ?? null; })()`;
}

/**
 * Circé: a video link keeps its words. Save Transcripts is on by default and
 * sits with Download Videos Automatically and Subtitles, so turning on all
 * three keeps everything. yt-dlp is not resolved in the offline sandbox, so
 * the caption fetch itself is proven by unit tests and the live case below.
 */
exports.circeTranscriptCases = [
  {
    id: "settings.save-transcripts-default-and-persist",
    queries: ["settings.get", "settings.setVideoDownload"],
    async verify(controls) {
      const { query, run, waitFor, snapshot, mode } = controls;
      const { navigate } = createNavigation(controls);
      const before = (await query("settings.get")).videoDownload;
      try {
        // On by default; downloading every video stays opt-in because of its disk cost.
        assert.equal(before.saveTranscripts, true);
        assert.equal(before.autoDownload, false);

        await navigate("/settings/videos", VIDEOS_READY);
        assert.equal(
          await run(
            `${switchFor("Save Transcripts")}?.getAttribute('aria-checked')`,
          ),
          "true",
        );
        // The three rows that together keep everything share one group.
        for (const title of [
          "Save Transcripts",
          "Download Videos Automatically",
          "Subtitles",
        ]) {
          assert.equal(await run(groupOf(title)), "Video Downloads", title);
        }
        await snapshot(`${mode}-settings-save-transcripts`);

        // The switch writes through this surface's transport and survives a reload.
        await run(`${switchFor("Save Transcripts")}.click()`);
        await eventually(
          () => query("settings.get"),
          (row) => row.videoDownload.saveTranscripts === false,
          "Save Transcripts turned off from the page",
        );
        await navigate("/settings/videos", VIDEOS_READY);
        await waitFor(
          `${switchFor("Save Transcripts")}?.getAttribute('aria-checked') === 'false'`,
        );
        assert.equal(
          (await query("settings.get")).videoDownload.autoDownload,
          false,
          "turning transcripts off leaves video downloads alone",
        );

        // The query accepts the field on both transports and keeps the rest.
        const saved = await query("settings.setVideoDownload", {
          saveTranscripts: true,
        });
        assert.equal(saved.ok, true, JSON.stringify(saved));
        assert.equal(saved.videoDownload.saveTranscripts, true);
        assert.equal(saved.videoDownload.maxHeight, before.maxHeight);
        await navigate("/settings/videos", VIDEOS_READY);
        await waitFor(
          `${switchFor("Save Transcripts")}?.getAttribute('aria-checked') === 'true'`,
        );
        return {
          defaultOn: true,
          autoDownloadStaysOff: true,
          groupedWithDownloads: true,
          pageWritesThroughTransport: true,
          persistsAcrossReload: true,
        };
      } finally {
        await query("settings.setVideoDownload", {
          saveTranscripts: before.saveTranscripts,
        });
        await navigate("/", "document.querySelector('[data-library-search]')");
      }
    },
  },
];

/** YouTube's first upload carries captions and is already used by the live downloader case. */
const CAPTIONED_VIDEO = "https://www.youtube.com/watch?v=jNQXAC9IVRw";
const CAPTIONED_VIDEO_ID = "jNQXAC9IVRw";
/** Said in the clip ("really, really long trunks"), never in its title or description. */
const SPOKEN_WORD = "trunks";

/** Harvest, the yt-dlp info pass and the caption fetch all run between save and transcript. */
const TRANSCRIPT_TIMEOUT_MS = 4 * 60_000;

/**
 * Live: register in `live-cases.cjs`. Uses the real yt-dlp and YouTube, so it
 * runs only with `pnpm e2e:live`.
 */
exports.circeTranscriptLiveCases = [
  {
    id: "live.video-link-transcript-without-video",
    queries: [
      "settings.get",
      "settings.setVideoDownload",
      "downloader.probe",
      "saves.list",
      "saves.quickAdd",
      "saves.get",
      "saves.searchFts",
      "saves.bulkEdit",
    ],
    async verify({ query }) {
      const before = (await query("settings.get")).videoDownload;
      const owned = async () =>
        (await query("saves.list", { limit: 10_000 })).filter(
          (save) => save.sourceId === CAPTIONED_VIDEO_ID,
        );
      try {
        await query("settings.setVideoDownload", {
          saveTranscripts: true,
          autoDownload: false,
        });
        // The step never installs yt-dlp; the probe does, as it would for a Download dialog user.
        const probed = await query("downloader.probe", {
          url: CAPTIONED_VIDEO,
        });
        assert.equal(probed.ok, true, JSON.stringify(probed));
        await purge(
          query,
          (await owned()).map((save) => save.id),
        );

        const added = await query("saves.quickAdd", { url: CAPTIONED_VIDEO });
        assert.equal(added.ok, true, JSON.stringify(added));
        const save = await eventually(
          () => query("saves.get", { id: added.id }),
          (row) =>
            row?.status === "complete" && row.transcriptModel === "captions"
              ? row
              : null,
          "site captions kept as the transcript",
          TRANSCRIPT_TIMEOUT_MS,
        );
        assert.equal(save.source, "youtube");
        // Only the words: no video, subtitle or text file joins the Save.
        for (const kind of ["video", "subtitle", "text_file"]) {
          assert.ok(
            !save.files.some((file) => file.kind === kind),
            `${kind} file kept`,
          );
        }

        // Read lists leave the transcript out, so a word spoken in the clip but absent from its
        // title and description proves the captions reached the search index.
        const known =
          `${save.title ?? ""} ${save.description ?? ""}`.toLowerCase();
        assert.ok(!known.includes(SPOKEN_WORD), known);
        const fts = await eventually(
          () => query("saves.searchFts", { q: SPOKEN_WORD }),
          (result) => (result.ids.includes(added.id) ? result : null),
          `spoken word "${SPOKEN_WORD}" found by keyword search`,
        );
        assert.ok(fts.ids.includes(added.id));
        return {
          transcriptFromCaptions: true,
          noVideoFile: true,
          spokenWordSearchable: true,
        };
      } finally {
        await purge(
          query,
          (await owned()).map((save) => save.id),
        );
        await query("settings.setVideoDownload", {
          saveTranscripts: before.saveTranscripts,
          autoDownload: before.autoDownload,
        });
      }
    },
  },
];
