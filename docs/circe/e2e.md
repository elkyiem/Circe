# Desktop and browser regression suite

`pnpm e2e` runs finite desktop and shared desktop/browser scenarios against built
bundles. It creates disposable Libraries and app profiles, requires a desktop
session, and leaves the shared development runtime alone. Build first:

```sh
pnpm build
pnpm --filter @pond/desktop build:web
pnpm e2e
```

On Linux without a desktop session, use `xvfb-run -a pnpm e2e`. The runner clears
`ELECTRON_RUN_AS_NODE` and development renderer URLs for its children. It runs
sequentially, bounds each fixture's lifetime, stops its process tree on timeout or
cancellation, and exits nonzero on failure. It does not retry failing scenarios.
Never point fixture scripts at a personal Library.

```sh
pnpm e2e --list
pnpm e2e --suite=parity
pnpm e2e --suite=desktop-startup,desktop-chat-stream
pnpm e2e:coverage
```

`pnpm e2e:ci` additionally runs the existing isolated browser integration suite
in CI. That runner owns its temporary host and exits after verification. Local
chats must use the designated shared host for the browser-only scripts, following
the [runbook](runbook.md#verification); setting `CI=1` locally does not authorize
starting another host. No dev or watch command belongs in E2E verification.

## What runs

- Desktop startup, detached image preview, preload reads, offline chat streaming
  and cancellation, reviewed operations and Undo, folder rules and transfers,
  backup manifests, and Library trust checks use the existing smoke fixtures.
- Shared scenarios in `apps/desktop/scripts/e2e/` run unchanged through native
  `window.pond` preload and the browser's real authenticated HTTP adapter. They
  assert edits, Unicode Tags and Tag Groups, folder hierarchy and membership,
  rule application, Saved Views and Smart Folders, Canvas persistence and stale
  write rejection, Fish/chat lifecycle, preferences, paginated retrieval, visible
  search results, reload, trash, restore, and purge. A loopback RSS server exercises
  real Watch creation, Source scheduling and incoming rules, harvesting, repeated
  Sync deduplication, persisted Sync history, and removal on both transports.
  Pipeline and per-Source pause/resume, plus persisted bulk-edit Undo/Redo, are also
  shared scenarios. Normalized outcomes must
  match across both surfaces, in addition to each scenario's expected assertions.
- Pond 2.4–2.7 additions run as shared scenarios too: keyword search staying
  inside folder and Trash scope, Fetch All and Fetch on Launch, new Source saves
  filed into the Source's folder, purged items not fetched again, source-gate
  hourly/daily limits, Library logo cropping and Pond tints, the Canvas
  minimap, and offline Download dialog validation. Circé offers no updates:
  `updates.absent-in-circe` checks that Settings and the Help menu have no
  Check for Updates or Automatic Updates, and that the host refuses
  `updates.checkNow` to browsers.
  UI scenarios navigate with `e2e/navigation.cjs` and save a screenshot per
  surface.
- Pond 2.7.0.1 additions (upstream `main` after the v2.7.0 tag) run as shared scenarios: Quick Add capturing into the Inbox
  and a chosen folder, folder previews, Inbox processing with scoped toast
  Undo/Redo steps (including a stale step refused under a newer favorite and
  global Undo reporting its step), Library Health check/recheck/poster retry,
  the host's app icon appearance, and Split Posts after a carousel split. A UI
  tour opens the Inbox review deck, runs Check Library, and screenshots the
  Library settings (Inbox and Devices groups) and Split Posts on both surfaces.
  `pnpm e2e:live` also exports a page's files to the Library and to a folder
  (desktop) or as one zip download (browser). The ring over other apps is a
  host-screen window, so browser Settings hide it.
- Pond 2.7.0.2 additions run as shared scenarios (`e2e/folder-import-cases.cjs`):
  files imported into the folder on screen, and a re-import kept as the existing
  Save adds the new folder without dropping earlier ones; a clipboard image
  imported from a folder view is filed into that folder (the browser previously
  ignored the folder). The UI tour screenshots, on both surfaces, an empty
  folder's Add Files action, a pasted image filed into the open folder with its
  Show in Library toast returning to and selecting the Save, the pinned section
  collapsing and persisting `pinnedCollapsed`, View Thumbnail at full size
  (served from `/web/media` in the browser), and Recently Added → Added Today
  keeping its filter in the browser URL `/recently-added`. The clipboard
  scenarios borrow the host's system clipboard and restore its items afterwards.
  Not covered end to end: Add Files' file picker itself, the date picker behind
  Choose Date, arrow-key fixes after clicking a viewer tool or Favorite, Enter
  during IME composition, the Details preview height, the Details inspector
  clearing when its Save leaves the grid, card-capture design tokens, and the
  repair of links in posts synced from X (it needs signed-in Source Sync). Each
  has upstream unit tests.
- Pond 2.8.3.1 additions (upstream `main` after the v2.8.3 tag) run as shared
  scenarios (`e2e/upstream-2-8-cases.cjs`): Rules (create, test, preview, Save
  search, rename, disable, duplicate, Apply to Existing Saves as one Undo step with
  its activity, cancel), folder templates (save from a folder with subfolders,
  duplicate, apply with fresh folder IDs, delete), Inbox Notifications (post, read,
  snooze and return, resolve, delete), Fish sections and arrangement, Duplicates
  (exact pair found, Keep Separate stored, index rebuild and status, a trashed match
  restored by an explicit "restore" decision on re-import, Group Saves into one
  gallery that trashes its members) with Storage insights (largest Saves and files,
  attribution, duplicate bytes), clipboard import through staging and duplicate
  review plus Copy Prompt, and Export Share Page (a folder with `index.html` on
  desktop, one `Share Page.zip` download in the browser) with Share Links refusing
  to publish without a Share Host. Source incoming tags and folders are now Rules
  (`newSave` on the Watch), asserted after the Save settles. A UI tour screenshots
  a folder's own route (`/folders/<id>` in the browser), an old Circé browser link
  (`/?folder=<id>`) moving to that route, Settings › Rules and › Storage, and the
  Sources intro (the browser names the paired Circé extension instead of linking
  Pond's store build).
  The harness answers only the "Export Share Page" folder prompt, records Finder
  reveals, and runs main with the development host's app path (`apps/desktop`) so
  it finds `packages/share-page/dist`. Library Transfers are checked as rows in the
  Downloads table (desktop folder-rules smoke) and in Settings › Backups (2.3.1
  parity). Not covered end to end: Share Links against a real Share Host, video
  compression to HEVC (`conversion.compressVideos`), Regenerate in chat, Show in
  Finder for exports (`transferJobs.reveal`, desktop-only and hidden in the
  browser), LinkedIn Sources and other signed-in Sources, global quick capture, the
  Finder Quick Action, the drag to file ring, trackpad haptics, the translucent
  window, the MCP server and Claude Desktop install, hover-play and Quick Preview
  gestures, and the card renderer. Each has upstream unit tests; the browser omits
  the macOS-only ones.
- Pond 2.8.4.1 additions (upstream v2.8.4 and `main` after it) run as shared
  scenarios (`e2e/upstream-2-8-4-cases.cjs`): Import Zotero from the New menu (a
  `zotero.sqlite` fixture with a stored PDF, a child note, an author, an abstract, a
  tag and a nested collection becomes one Save in nested Folders, and a second
  import adds nothing), filing an Inbox Save into two Folders as one Undo step that
  also undoes "processed", the Web Cache size, and cancelling a Library switch with
  none waiting. Desktop answers its native folder dialog (the harness queues the
  fixture folder); the browser answers its real folder chooser through the
  DevTools file-chooser intercept. The browser uploads only `zotero.sqlite`, its
  `-wal`/`-shm` files and `storage/<key>/<file>`, and the host assembles them in a
  private work folder, the same way it does for the Eagle Library import. Zotero
  linked files under a Base Directory count as missing in the browser, because the
  host can't match the uploaded copy to a Zotero profile. Upstream's
  `deleted-sources/<computer>.json` tombstone file and the Library's download
  settings no longer recreate a missing Library folder (found by the displaced
  Library parity check). Not covered end to end: Clear Web Cache
  (`reset.clearWebCache`, host-only like the other cache resets), the extension's
  "Already saved" badge (the paired extension asks `saves.lookup` through the host
  bridge, covered by a unit test), picking up Library changes synced from another
  Mac, waiting for iCloud Drive during a switch, the Fish chat restyle, the
  Pinterest, Threads, LinkedIn, X and GitHub harvest fixes, and HEIC orientation.
  Each has upstream unit tests.
- Pond 2.8.6.1 additions (upstream v2.8.6 and `main` after it) run as shared
  scenarios (`e2e/upstream-2-8-6-cases.cjs`): Rediscover from the command menu (a
  Zotero item keeps its 2024 date added, so it is old enough; the other older Saves
  are marked as shown, so the pick is that Save on any Library; Show Another then
  says there is nothing else or goes back to the one shown longest ago), a Share
  Page exported from a Smart Folder takes the Smart Folder's name (zip download in
  the browser, folder on desktop), and Select Multiple in the Save inspector stages
  two Folders and assigns them in one step. The Sources watch scenario also checks
  the Recent Saves column (`sources.recent`) newest first. The web host now passes
  a Smart Folder's `savedViewId` to the Share Page export, which it dropped before.
  A cancelled video frame sample is never recorded as a file ffmpeg can't read.
  Not covered end to end: private Pinterest boards through an Account, TikTok photo
  posts and collections, rate-governor pacing, ingest recovery and repair of
  half-finished Saves, profile identity cards, post cards rendered in a worker
  process, the exit watchdog, MCP processes on update, and the slider restyle.
  These need provider accounts, crashes or native quit paths; each has upstream
  unit tests.
- Pond 2.9.3 additions (upstream v2.8.7 to v2.9.3) run as shared scenarios
  (`e2e/upstream-2-9-cases.cjs`). Notes: New Note writes Markdown into the
  Note's file, a `pond://item/` link lists the Note under the linked Save's
  Mentioned In, an edit keeps the replaced text as a version that reads back and
  restores (the restore keeps the newer text too), and a picture reaches the Note
  from the visiting device (a host path on desktop, an upload in the browser);
  the Notes view lists the Note. Explore: a Folder's map comes back with typed
  columns on both transports, its facets name each Save's kind, neighbours never
  include the Save itself, and the WebGL2 map draws and focuses the Save it was
  opened on. Memory: a Markdown unit written into the Library's `memory/` folder
  is indexed with the Save it cites, Confirm in the Memory view writes
  `confirmedAt` back into the file, and Forget retires it. PDFs: the text of an
  imported PDF is extracted, read back as its excerpt, and found by full-text
  search in the Library search box. Pond reads document text only on AC power,
  so on battery the scenario checks the import and both queries, prints
  `E2E_CASE_SKIPPED`, and leaves extraction unproven; rerun it plugged in.
- Pond 2.11.0.1 additions (upstream v2.10.0 to v2.11.0 and one commit after) run
  as shared scenarios (`e2e/upstream-2-11-cases.cjs`). A Library logo with a
  custom hex tile and glyph color persists through both transports' validation,
  a swatch name still does, and a malformed color is refused. The `annotation:`
  keyword and the Annotation search scope find a Save by its notes. The rail's
  Explore button opens the whole-Library map full page, and the Organize panel
  shows its Style (Flat/3D) and Shape choices. A marquee over three Note blocks
  selects them, and the grip menu's Copy Markdown puts exactly those blocks on
  the system clipboard. The `updates.*` queries are host-only and stay pending.
- Pond 2.12.5.1 additions (upstream v2.12.0 to v2.12.5 and ten commits after) run
  as shared scenarios (`e2e/upstream-2-12-cases.cjs`). Excerpts: a passage
  from a Note keeps its text when the Note changes until it is updated, takes
  comments, goes on a Canvas, moves between Notes, and is deleted and restored;
  PNG regions are stored and their pictures served (base64 over HTTP in the
  browser). A Note locks with a password, its text stays out of every read while
  locked, a wrong password is refused and the right one opens it. A folder's
  Custom Order persists on the host. An unknown watched-folder ID is refused.
  Related transcript and embedding input queries answer. A UI tour screenshots an
  Excerpt's source, a locked Note, Settings as a dialog and the interface in
  Korean. `librarySync.*` and `pondSync.*` are host-only and stay pending.
  Not covered end to end: Split View, Filmstrip, Library sync against a real
  service, Touch ID, picking or replacing a watched folder in the browser
  (`web-host-maintenance-cases.cjs` covers it, only with `CI` set), Related search
  ranking, X article embeds and the iOS app.
- Pond 2.13.0 additions run as shared scenarios
  (`e2e/upstream-2-13-cases.cjs`). Smart Folder rules are replaced without
  touching the name, a selection is summed up in one query, the open Library has
  a status line, a link that is no album or Drive folder is refused, and Text
  Size scales the page on both surfaces; a browser keeps its own size. The second
  Library window, Google sign-in and `embedding.*` are host-only and stay pending.
  Not covered end to end: two Library windows at once, watching a real iCloud
  album or Drive folder, text vectors from the real model, Connect to Server, and
  saves the extension sends while Circé is closed.
- Circé-only features run as shared scenarios (`e2e/circe-*-cases.cjs`).
  `search.archived-page-body-text` saves a page from a local server, waits for
  its archive and text, finds it by a word that is only in the article body, and
  checks that navigation text is left out. `search.typed-filter-becomes-chip`
  types `type:` plus a word into the Library search box and checks the filter
  chip and the narrowed result. `explore.theme-labels-query` checks that
  `explore.themes` answers for the same scope and version as `explore.layout` on
  both transports and names nothing for a two-Save map. `explore.labels-switch`
  checks that Labels is on by default, stays off when the panel reopens, and is
  greyed out for any grouping but Meaning. Untested: a theme label being named
  and drawn, because the sandbox has no embeddings, so no map reaches the 24
  placed Saves a theme needs; region detection and naming are covered by unit
  tests on a seeded index only.
- More Circé-only scenarios. `web.page-screenshot-cover` saves a long page with
  no preview image and checks the full-page screenshot is stored, is taller than
  the viewport and is the cover. `web.page-screenshot-beside-preview-image`
  checks the preview image stays the cover with the screenshot as a second
  file. `web.page-screenshot-setting-off` checks nothing is stored with Page
  Screenshots off. `tags.set-intent-from-context-menu` sets an intent on two
  Saves from the context menu, checks the Intent group and its tags exist once,
  that switching replaces the tag, that None removes it, and that the tag
  filter finds the Saves. `settings.save-transcripts-default-and-persist`
  checks Save Transcripts is on by default, sits in the Video Downloads group and
  persists through both transports. Untested: the Intent row in Import from
  Links (browser test only), reaching the screenshot in the viewer, and a real
  caption fetch, which only the live case
  `live.video-link-transcript-without-video` proves (`pnpm e2e:live`).
- OCR scenarios need the `pond-ocr` helper (`pnpm --filter @pond/desktop
  build:ocr`), macOS and AC power; otherwise they print `E2E_CASE_SKIPPED` and
  prove nothing. `search.scanned-pdf-text-and-searchable-copy` imports a scanned
  PDF drawn in the page, waits for its text, finds it by a word that is only in
  the scan, checks the excerpt, and checks the searchable copy is a second file
  with the original untouched. `settings.searchable-pdf-copies-off` checks the
  text is still read but no copy is written. `enrichment.photo-text-with-apple-vision`
  checks a photo of a document gets its text from the helper.
  `saves.recognizeText` is host-only and stays pending. Untested: handwriting,
  very long scans, real phone photos and the packaged app's helper path.
- MCP over HTTP (`/api/v2/mcp`, desktop only): initialize and `tools/list` on
  separate requests answer with Pond's tools including `read_memory`
  (`http/mcp.test.ts`). Untested end to end: a request without or with a wrong
  Local API Token gets 401, a scoped token is refused, and a `remember` through
  it lands with the app's writer. Check these by hand against the running app.
- Agent memory (Circé only, desktop): a host names itself on each HTTP request
  with `X-Circe-Client`, and its writes are recorded as `mcp:<name>`. A name in
  Settings, Model Context Protocol, Trusted Agents may write `directive` and
  `context` memory and correct it; any other agent is refused
  (`corrections.test.ts`). `correct_memory` marks a memory stale or forgotten,
  merges a duplicate and restores any of them, without deleting a file. Recall,
  the overview and a fish chat's standing memory leave out a memory a live one
  supersedes, even when only the old one matches the query, and every write is
  one commit in `<Library>/memory/.git` (`recall.test.ts`). Untested end to
  end: the header and the trust setting through the HTTP endpoint, the Trusted
  Agents field in Settings on desktop and web, and a `git revert` in `memory/`
  being read back by the running app. Check these by hand against the running
  app.
- `CIRCE_E2E_ONLY=id,id pnpm e2e --suite=parity` narrows a local run to the
  scenarios under work. The suites run the built bundles, so rebuild both first.
  The full run stays the proof.
- The headless server suite (`smoke-headless-server.cjs`, `pnpm e2e
  --suite=headless-server`) runs `Pond --server` as its own process: refused flag
  combinations and a short `POND_SERVER_TOKEN`, a created `server-token` file
  readable only by its user and reused after a restart, `app/info` without a token
  and without an MCP command, 401 without or with a wrong token, the Host guard
  (a rebinding name is refused, an `--allow-host` name passes), the Origin guard
  (a foreign origin is refused, an `--allow-origin` origin gets CORS and its
  preflight), no Library switching, a loopback page enqueued and captured by the
  server (a second enqueue reuses the Save), `library_mismatch` on an edit pinned
  to another Library, a note edit read back as text, the single-instance refusal
  for a second server on the same data folder, and a SIGTERM that exits 0 and keeps
  the edit after a restart. The same run opens Library > Connect to Server in the
  desktop app: a wrong token is reported, the right one lists the server's Saves,
  a link saved in the window lands on the server, and the token never reaches the
  page.
- Circé fixes made in this sync: the browser transport now carries Explore's
  numeric typed arrays (it only kept `Uint8Array`, so the map broke in the
  browser); a picture added to a Note in the browser is uploaded from the visiting
  device instead of read from the host's clipboard or paths; Insert Screenshot and
  the Markdown default-app settings are hidden in the browser; a Note's linked
  file opens in a new browser tab; the enrichment owner may read
  `saves.embeddingInput` (once `saves.documentExcerpt`), so PDF Saves still get text embeddings; the MCP
  launch keeps Circé's sandbox and uses upstream's plain Node launcher only in a
  packaged build; the extension can never reach the MCP-only `app.navigate` and
  `memory.remember` messages; and the Library-unavailable check now runs inside
  upstream's shared API app, so the headless server has it too.
  Not covered end to end: `agent.startMemorySetup` and Fish learning and reflect
  (they need a model provider), `saves.retitleNote`, the docked Note pane, Quick
  Look and the default Markdown app, Save to Pond from Finder, the extension's
  relay seeds and YouTube session rotation, and touch pinch on the Explore map.
- Backlog scenarios (`e2e/backlog-cases.cjs`) cover host queries that had no
  shared assertion: folder batch create, create with Saves, summaries, filing one
  Save into two Folders, batch rename, move to the top level and color; converting
  a tag into a tag group, merging groups and batch-renaming Saved Views; full-text
  and rule search, raw JSON, paging the whole Library, trashing, Restore All and
  Empty Trash with the sidebar counts; renaming a Save from a pattern, changing a
  file extension, analyzing colors and choosing a primary color (a color the Save
  doesn't have is refused), and creating a blank Word document; API tokens (the
  list never returns the secret) and rotating the ingest token; conversion presets;
  the queue, downloads, sync, storage, integrity, rescan, onboarding, auto-import
  and enrichment status reads; placing Saves on a Canvas; and storing a disabled
  Fish MCP server, setting a tool's access and removing it.
- Existing upstream parity scenarios cover carousel and batch splitting, media
  filename encoding, sensitivity overrides, video seeking, keyboard playback,
  arrow-key volume, click-to-pause, setting a carousel image as the thumbnail,
  Are.na conversion and progress, missing originals, repair previews, displaced
  Library recovery, and durable transfer dismissal on both surfaces.
- The browser CI suite retains its HTTP, session, stale history, upload/download,
  import/export, conversion, Canvas, extension, connection, responsive browser UI,
  identity, release, Sources, Fish and chat checks. These are browser integration
  coverage; they do not imply every native UI gesture has a parity test.

The browser exercised here is Electron's sandboxed Chromium renderer with no
preload. Firefox, Safari, real phone touch/clipboard behavior, OS file dialogs,
native sharing/font installation, model quality, and signed-in Source Sync still
need their dedicated checks. Live provider, model download and source drift tests
stay separate from offline regression checks. `apps/website` is the marketing site;
the web app under test is Circé's browser renderer in `apps/desktop`.

## Coverage is an explicit backlog

`apps/desktop/scripts/e2e/coverage.json` records every query's browser access,
its shared scenarios (or `pending`), and the renderer route files. An offline
test in `pnpm check` fails when an upstream sync adds, removes, reclassifies, or
renames a query/route, or changes a scenario's declared query coverage.

The parity suite declares the queries it asserts in `e2e/parity-scenario.cjs`;
the inventory counts them and the suite fails if one is not exercised.

`pending` means a shared behavior assertion is still needed. Existing browser or
unit tests may cover that operation, but it is not counted as shared parity.
Host-classified queries can also have dedicated browser endpoints; classification
alone is not evidence that a feature is desktop-only. `pnpm e2e:coverage` lists
every gap. A green run proves only the listed scenarios, never “all features.”

After **each upstream sync**:

1. Read the upstream feature and bug-fix diff, including UI and event changes that
   introduce no query or route. The inventory guard cannot infer those changes.
2. Add a scenario for each new behavior or fix. Give it a stable descriptive ID,
   declare the queries it exercises, and assert expected persisted and visible
   behavior. Use fixtures and loopback data, never accounts or provider keys.
3. Add shared scenarios to the appropriate `e2e/*-cases.cjs` file and register new
   case modules in `shared-cases.cjs`. Every declared query must execute during
   that scenario. Normalize random IDs/timestamps out of returned outcomes.
4. Review the changed entries in `coverage.json`. Associate queries with the
   scenario IDs; explicitly leave unsupported/unimplemented assertions `pending`
   and describe the limitation in the sync PR. Do not blanket-refresh the ledger
   to silence a failure. Remove entries only when the product operation was removed.
5. Run `pnpm check`, rebuild both bundles, and run `pnpm e2e`. Nothing runs these on
   GitHub, so the local run is the only one.

## Live suite

`pnpm e2e:live` runs scenarios that need real binaries or provider APIs, on the
desktop preload and the authenticated browser, in a disposable Library. It is
never part of `pnpm e2e`. It reuses a yt-dlp Pond already installed (the Circé
sandbox or `~/Library/Application Support/Pond/bin`) and otherwise downloads it.
The native folder picker and Finder are replaced in the harness's main process,
so the real `downloader.pickExportFolder` and `downloader.reveal` queries run
unattended; browser downloads are saved into the sandbox.

- `live.downloader-probe-download-export`: probes a local `.mp4` and YouTube's
  19-second "Me at the zoo", samples frames, downloads it into the Library at
  240p, exports M4A audio (a host file on desktop, a browser download on the
  web) and checks Reveal.
- `live.mymind-rejects-invalid-key`: the real mymind API rejects a well-formed
  unknown key and no Source is created.
- `live.mymind-connect-and-sync` runs only with a real read-only key supplied as
  files: `CIRCE_E2E_MYMIND_KID_FILE=… CIRCE_E2E_MYMIND_SECRET_FILE=… pnpm e2e:live`.
  It connects, waits for an error-free import, and disconnects.

Known upstream issue: Add to Library from the Download dialog fails for a bare
media link (`.mp4`): the probe succeeds, but the web harvest rejects the
non-HTML response (`web fetch non-html content-type`). Site links work.

Prioritize remaining shared coverage for full Canvas editing/export, keyboard
selection and Undo/Redo, signed-in Source Sync and Downloads recovery, imports and exports,
Library lifecycle/backup/restore, offline reconnect, archive replay, and settings
UI across breakpoints. Add genuine browser-engine CI jobs when their harnesses
exist; Chromium platform emulation is not a Safari or Windows test.

## Evidence

The runner writes `.artifacts/e2e/results.json`, `junit.xml`, and one log per suite.
Shared scenarios write per-case durations, observed queries, expected outcomes and
errors to `.artifacts/web-verification/upstream-231/{desktop,web}-features.json`.
Failures also capture renderer text and screenshots with the scenario ID.
Circé CI uploads reports and screenshots on success and failure for seven days.
Each run replaces its suite logs and summary; archive evidence before another run
if you need to compare runs.
