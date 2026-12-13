import { expect, it } from "vitest";
import { WebPageExtractor } from "./web";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const FAVICON = "https://example.com/favicon.png";

/** Only the root favicon exists; every other URL answers with a 404 page. */
async function fetchFavicon(url: string): Promise<Response> {
  return url === FAVICON
    ? new Response(PNG_BYTES, { headers: { "content-type": "image/png" } })
    : new Response("<html>Not found</html>", {
        status: 404,
        headers: { "content-type": "text/html" },
      });
}

function extract(html: string, pageScreenshots: boolean) {
  const extractor = new WebPageExtractor({
    fetchHtml: async () => ({ kind: "page", html }),
    renderHtml: async () => html,
    fetchFavicon,
    pageScreenshots: async () => pageScreenshots,
  });
  return extractor.extract({ url: new URL("https://example.com/notes") });
}

it("Circé: leaves the cover to the page screenshot instead of the favicon", async () => {
  const capture = await extract(
    "<html><head><title>Notes</title></head></html>",
    true,
  );
  expect(capture.media).toEqual([]);
  expect(capture.extras?.faviconUrl).toBe(FAVICON);
});

it("Circé: keeps the favicon cover while page screenshots are off", async () => {
  const capture = await extract(
    "<html><head><title>Notes</title></head></html>",
    false,
  );
  expect(capture.media).toEqual([{ url: FAVICON, type: "image" }]);
});

it("Circé: keeps a share image as the cover either way", async () => {
  const capture = await extract(
    '<html><head><title>Notes</title><meta property="og:image" content="https://example.com/share.jpg"></head></html>',
    true,
  );
  expect(capture.media).toEqual([
    { url: "https://example.com/share.jpg", type: "image" },
  ]);
});
