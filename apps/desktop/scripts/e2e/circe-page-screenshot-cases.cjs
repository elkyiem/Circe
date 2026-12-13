const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { eventually, pngBytes, purge } = require("./fixtures.cjs");

/** The page load, scroll settle and encode run in the background pipeline, which waits for an idle machine. */
const SCREENSHOT_TIMEOUT_MS = 5 * 60_000;
const VIEWPORT_HEIGHT = 900;
const SCREENSHOT_WIDTH = 1440;
const SCREENSHOT_MAX_HEIGHT = 12_000;
const PAGE_HEIGHT = 4200;

/** A portfolio-style page far taller than one screen; `ogImage` adds a share image. */
function portfolioPage({ nonce, ogImage }) {
  const sections = ["#1f3b73", "#c8553d", "#2a9d8f", "#f2c14e"]
    .map(
      (color, index) =>
        `<section style="height:${PAGE_HEIGHT / 4}px;background:${color};color:#fff;font:48px sans-serif;padding:40px">Project ${index + 1}</section>`,
    )
    .join("");
  const share = ogImage
    ? `<meta property="og:image" content="${ogImage}">`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Studio ${nonce}</title>
<meta name="description" content="Selected work from a small studio.">
${share}
</head><body style="margin:0">${sections}</body></html>`;
}

/** Serves the page and, when given, its share image from a local origin. */
async function servePortfolio({ nonce, png }) {
  const server = createServer((request, response) => {
    if (request.url === `/studio-${nonce}`) {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(
        portfolioPage({
          nonce,
          ogImage: png ? `${origin()}/share-${nonce}.png` : null,
        }),
      );
      return;
    }
    if (png && request.url === `/share-${nonce}.png`) {
      response.setHeader("content-type", "image/png");
      response.end(png);
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = () => `http://127.0.0.1:${server.address().port}`;
  return {
    url: `${origin()}/studio-${nonce}`,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => {
        server.close(resolve);
      });
    },
  };
}

const screenshotOf = (save) =>
  save.files.find((file) => file.kind === "page_screenshot");
const thumbnailsOf = (save) =>
  save.files.filter(
    (file) => file.kind === "thumbnail" || file.kind === "thumbnail_dark",
  );

/** Saves a page with the given storage settings and waits for its pipeline to finish. */
async function saveWith(query, url, storage) {
  await query("settings.setPrefs", { storage });
  const added = await query("saves.quickAdd", { url });
  assert.equal(added.ok, true, JSON.stringify(added));
  const save = await eventually(
    () => query("saves.get", { id: added.id }),
    (row) => (row?.status === "complete" ? row : null),
    "web save finished",
    SCREENSHOT_TIMEOUT_MS,
  );
  return { id: added.id, save };
}

const QUERIES = [
  "settings.getPrefs",
  "settings.setPrefs",
  "saves.quickAdd",
  "saves.get",
  "saves.bulkEdit",
];

/** Circé: every generic web save keeps a full-page screenshot as its own file. */
exports.circePageScreenshotCases = [
  {
    id: "web.page-screenshot-cover",
    queries: QUERIES,
    async verify({ query, nonce }) {
      const page = await servePortfolio({ nonce, png: null });
      const prefs = await query("settings.getPrefs");
      const ids = [];
      try {
        const { id, save } = await saveWith(query, page.url, {
          autoArchive: false,
          pageScreenshots: true,
        });
        ids.push(id);

        // The whole page, at the desktop width, longer than one screen and within the cap.
        const shot = screenshotOf(save);
        assert.ok(shot, JSON.stringify(save.files));
        assert.match(shot.path, /^page-screenshot\.[a-z]+$/);
        assert.equal(shot.width, SCREENSHOT_WIDTH);
        assert.ok(shot.height > VIEWPORT_HEIGHT * 2, String(shot.height));
        assert.ok(shot.height >= PAGE_HEIGHT - 50, String(shot.height));
        assert.ok(shot.height <= SCREENSHOT_MAX_HEIGHT, String(shot.height));
        assert.ok(shot.mimeType?.startsWith("image/"), shot.mimeType);

        // No share image: the screenshot's top is the cover, in place of the favicon or text card.
        assert.equal(
          save.files.filter((file) => file.kind === "image").length,
          0,
          JSON.stringify(save.files),
        );
        const covers = thumbnailsOf(save);
        assert.equal(covers.length, 1, JSON.stringify(covers));
        assert.equal(covers[0].path, `${shot.path}_thumbnail.webp`);
        assert.ok(covers[0].width > covers[0].height, JSON.stringify(covers));

        return {
          width: shot.width,
          tallerThanViewport: true,
          coverFromScreenshot: true,
        };
      } finally {
        await purge(query, ids);
        await query("settings.setPrefs", { storage: prefs.storage });
        await page.close();
      }
    },
  },
  {
    id: "web.page-screenshot-beside-preview-image",
    queries: QUERIES,
    async verify({ query, run, nonce }) {
      const png = Buffer.from(await pngBytes(run, `share-${nonce}`), "base64");
      const page = await servePortfolio({ nonce, png });
      const prefs = await query("settings.getPrefs");
      const ids = [];
      try {
        const { id, save } = await saveWith(query, page.url, {
          autoArchive: false,
          pageScreenshots: true,
        });
        ids.push(id);

        // The share image stays the cover; the screenshot is a second file beside it.
        const preview = save.files.find((file) => file.kind === "image");
        assert.ok(preview, JSON.stringify(save.files));
        const shot = screenshotOf(save);
        assert.ok(shot, JSON.stringify(save.files));
        assert.ok(shot.height > VIEWPORT_HEIGHT * 2, String(shot.height));
        assert.ok(
          thumbnailsOf(save).every(
            (file) => !file.path.startsWith("page-screenshot"),
          ),
          JSON.stringify(save.files),
        );
        return { previewCover: true, screenshotKept: true };
      } finally {
        await purge(query, ids);
        await query("settings.setPrefs", { storage: prefs.storage });
        await page.close();
      }
    },
  },
  {
    id: "web.page-screenshot-setting-off",
    queries: QUERIES,
    async verify({ query, nonce }) {
      const page = await servePortfolio({ nonce, png: null });
      const prefs = await query("settings.getPrefs");
      const ids = [];
      try {
        // The setting round-trips on both transports.
        await query("settings.setPrefs", {
          storage: { pageScreenshots: false },
        });
        assert.equal(
          (await query("settings.getPrefs")).storage.pageScreenshots,
          false,
        );

        const { id, save } = await saveWith(query, page.url, {
          autoArchive: false,
          pageScreenshots: false,
        });
        ids.push(id);
        assert.equal(screenshotOf(save), undefined, JSON.stringify(save.files));
        assert.ok(
          thumbnailsOf(save).every(
            (file) => !file.path.startsWith("page-screenshot"),
          ),
          JSON.stringify(save.files),
        );
        return { screenshot: false };
      } finally {
        await purge(query, ids);
        await query("settings.setPrefs", { storage: prefs.storage });
        await page.close();
      }
    },
  },
];
