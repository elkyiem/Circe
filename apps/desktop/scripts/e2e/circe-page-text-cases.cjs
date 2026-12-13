const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { eventually, purge } = require("./fixtures.cjs");

/** The archive crawl, the idle gate of the document text worker and its batch gap all sit between save and search. */
const PAGE_TEXT_TIMEOUT_MS = 5 * 60_000;

/**
 * Circé: the body text of an archived web page is searchable. The needle sits deep in the
 * article, outside the title, meta description and first paragraph the metadata harvest reads,
 * so only the page text read from the WARC can match it.
 */
function articlePage({ nonce, needle, chrome }) {
  const filler =
    "The harbour wakes slowly and the gulls keep their counsel. ".repeat(12);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Harbour log ${nonce}</title>
<meta name="description" content="A quiet morning at the harbour.">
<meta property="og:description" content="A quiet morning at the harbour.">
</head><body>
<nav><a href="/">Home</a> <a href="/about">${chrome}</a></nav>
<main><article>
<h1>Harbour log ${nonce}</h1>
<p>${filler}</p>
<p>${filler}</p>
<h2>Late entry</h2>
<p>By noon the ferryman logged a ${needle} drifting past the breakwater.</p>
</article></main>
<footer>Fixture footer</footer>
</body></html>`;
}

exports.circePageTextCases = [
  {
    id: "search.archived-page-body-text",
    queries: [
      "settings.getPrefs",
      "settings.setPrefs",
      "saves.quickAdd",
      "saves.get",
      "saves.searchFts",
      "saves.queryPage",
      "saves.documentExcerpt",
      "saves.bulkEdit",
    ],
    async verify({ query, nonce }) {
      const token = nonce.replaceAll("-", "");
      const needle = `pagebodyneedle${token}`;
      const chrome = `pagenavneedle${token}`;
      const html = articlePage({ nonce, needle, chrome });
      const server = createServer((request, response) => {
        if (request.url !== `/article-${nonce}`) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader("content-type", "text/html; charset=utf-8");
        response.end(html);
      });
      await new Promise((resolve) => {
        server.listen(0, "127.0.0.1", resolve);
      });
      const url = `http://127.0.0.1:${server.address().port}/article-${nonce}`;
      const prefs = await query("settings.getPrefs");
      const ids = [];
      try {
        await query("settings.setPrefs", { storage: { autoArchive: true } });
        const added = await query("saves.quickAdd", { url });
        assert.equal(added.ok, true, JSON.stringify(added));
        ids.push(added.id);

        // The generic web save archives the page; its own fields never carry the needle.
        const save = await eventually(
          () => query("saves.get", { id: added.id }),
          (row) =>
            row?.status === "complete" &&
            row.files.some(
              (file) =>
                file.kind === "archive" && file.path.endsWith(".warc.gz"),
            )
              ? row
              : null,
          "page saved with a web archive",
          PAGE_TEXT_TIMEOUT_MS,
        );
        for (const field of [save.title, save.description, save.notes]) {
          assert.ok(!String(field ?? "").includes(needle), String(field));
        }

        // The document text worker reads the archive, and the search row picks it up.
        const fts = await eventually(
          () => query("saves.searchFts", { q: needle }),
          (result) => (result.ids.includes(added.id) ? result : null),
          "archived page body found by keyword search",
          PAGE_TEXT_TIMEOUT_MS,
        );
        assert.deepEqual(fts.ids, [added.id]);

        // "Search All Fields" goes through the same index.
        const page = await query("saves.queryPage", {
          keywords: needle,
          limit: 10,
        });
        assert.deepEqual(page.ids, [added.id]);

        // Navigation is boilerplate: it is stripped before indexing.
        const nav = await query("saves.searchFts", { q: chrome });
        assert.deepEqual(nav.ids, []);

        // Semantic search embeds the start of the same text.
        const excerpt = await query("saves.documentExcerpt", { id: added.id });
        assert.match(excerpt.text ?? "", new RegExp(`^Harbour log ${nonce}`));
        assert.ok(!(excerpt.text ?? "").includes(chrome));

        return {
          archived: true,
          bodySearchable: true,
          searchAllFields: true,
          boilerplateStripped: true,
          excerptForEmbedding: true,
        };
      } finally {
        await purge(query, ids);
        await query("settings.setPrefs", { storage: prefs.storage });
        server.closeAllConnections();
        await new Promise((resolve) => {
          server.close(resolve);
        });
      }
    },
  },
];
