# Circé browser milestone

Status: native-backed browser implementation. Upstream baseline: Pond 2.0.1,
including upstream `main` through `029bfcb1` (2026-10-28). The usage target is one
active device at a time; stale tabs still cannot overwrite a newer Library state.

## Decision

The visiting browser runs Pond's React renderer, components, theme, router,
virtualized Library, search, folder controls and Save viewers. A separate Vite
entrypoint installs a browser implementation of the existing preload contract
before importing the application. The renderer is shared, not copied.

The resident Electron host retains SQLite/Drizzle, portable `.pond` files,
mutation journals, deduplication, durable tasks, utility-process processing,
Capture card rendering, hidden source windows and per-Account sessions. This
milestone requires Electron on the owner's machine; it is not an Electron-free
Node service or an always-on Linux deployment.

The optional local macOS Dock installer creates a separate `Circé.app` bundle
with a small native launcher and a copied Electron runtime. Its launch manifest
points to this checkout's built application and existing isolated profile. The
launcher prepares the existing private address, then replaces itself with the
Electron process, keeping the desktop and web listener in the same lifetime.
Electron's existing profile-scoped single-instance owner handles repeated opens.
This is a checkout launcher, not a replacement for the separately installed Pond
release, and it does not package Library data or credentials.

A separate loopback Hono listener serves the browser build and `/web` routes.
The browser has an explicit query allowlist independent of Agent discovery.
Existing validated query handlers own domain operations. The exhaustive query
and bridge classifications require a deliberate decision for every desktop
addition; classification alone does not mean a workflow has been verified.
Native paths, credential reads, destructive Library transitions and arbitrary
transactions are excluded. A bounded Save-edit endpoint checks original values
before committing through the executor and journal. Undo/Redo submit the observed
host-global history revision and reject a different history head. Device
presentation preferences overlay host preferences without replacing provider,
processing or storage settings.

Browser history carries Folder/Tag and ordinary Library scopes in URLs and
restores them through the existing Library state owner. Save URLs retain their
originating scope across reload. Browser toolbar navigation uses browser history;
the desktop keeps its existing memory history and Folder navigation behavior.

One Electron host owns all Library mutations and task settlement. Ingest fixtures
supply ordinary structured Capture Seeds to `enqueue`; the existing reconciler,
`capture_tweet`, media fetch, poster and finalize tasks produce real files and
metadata. Fixtures do not prove live platform sync or account authentication.

## Authentication and media

The host creates a random access key in the isolated sandbox with mode `0600`.
It is never bundled, logged or placed in a URL. The visitor supplies it through a
password field or a local file picker. Login creates an opaque, expiring,
HttpOnly, SameSite=Strict cookie; HTTPS origins also set Secure. Only session digests are persisted in a private 0600 file, bound to the current
access-key identity and expiry. Restart restores valid sessions for the same
Library; rotation and Library changes invalidate them. Logout durably removes the
session and immediately closes its event subscriptions.
Sessions are bound to the origin and active Library. Writes also send the Library
identity and revalidate it inside the mutation scope.
Failed login attempts are limited by socket address.

Queries, media and SSE use the same cookie and configured exact origin. Mutations
require the Origin header; foreign origins and mismatching Host headers are
rejected. There is no wildcard CORS. SSE sends SyncActions, connection heartbeats
and an explicit set of session, Source sync, preferences, transfer and Agent
notifications. Subscriptions are removed on disconnect; reconnecting after a gap
reloads the pool. The Agent endpoint wraps the existing AI SDK stream and stops
the exact chat/request on cancellation. Provider clients and Codex subscription
authentication remain on the host.

Media routes resolve only indexed files belonging to the requested Save, check
real path containment (including symlinks), and reuse Pond's media handler and
thumbnail selection. MIME types, HEAD, Content-Length, 206/416 responses and
single bounded/open/suffix byte ranges are retained. Browser responses are
private/no-store, carry nosniff and a sandbox CSP, and never expose host paths.
Frame extraction and compatible previews reuse host FFmpeg processing. Preview
URLs are bound to an indexed original and active Library, with authenticated
range delivery. Arbitrary `_meta`, `_replay` and video-cache paths remain blocked.
Archive replay uses per-session random origins under replay.elkyiem, a sanitized
WARC derivative and a pinned, read-only replay worker. The original archive stays
unchanged. Trusted Circé UI confirms external links; replay origins cannot access
application sessions or general APIs.

Visiting-device files are streamed to bounded, Library-bound staging using opaque
tickets. Existing importers own persistence and duplicate handling; replaying one
staged file import preserves its Save. Directory picks carry validated relative
names, resolved to Library folders through the existing folder owner. These
names are never used as host filesystem paths. Retried trees reuse folders by
name and parent, and uploads are bounded below host admission limits. Folder
creation, imports and membership stay inside one Library transfer so switching
must wait for settlement. Existing export operations produce
host-owned downloadable artifacts. ZIP is a transport envelope around the Pond
package, not a new Library format. Extraction rejects traversal and symlinks and
bounds expanded bytes. Conversion exports finish on the host and become
session-authenticated downloads. Clipboard and sharing act on the visiting device.

Canvas autosaves compare a hash of the content read by the client, inside the
mutation scope. Concurrent renames do not overwrite content, and a stale board
cannot replace another window's changes. Browser PNG/PDF export sends a validated
snapshot to one dedicated hidden Electron window. Its restricted preload can
read only snapshot Saves and capture rectangles inside that window. It reuses
Pond's Board, font loading and tiled renderer; it cannot mutate the Canvas or
capture the unrelated visible host window. Export retains the visiting device's
resolved theme. Native desktop export keeps its existing path.

Combine Images opens the same lazy-loaded component in a browser dialog. Create
uses the existing host compositor; Export returns an authenticated download.
The browser never supplies an output path on the host.

The extension can pair with an exact Circé address and Library. Its existing
capture tools, Source hooks, cookie API and session scheduler then use a narrow
HTTP adapter instead of native messaging. A separate unpacked Circé build has its
own extension ID, leaving the installed Pond extension and native host intact.
An unpaired standard Pond build retains native messaging. A paired request never
falls through to another local Library after a network or authorization failure.

The access-key file bootstraps pairing over HTTPS (or host loopback HTTP). The
extension stores only the resulting connection credential in extension-origin
IndexedDB; the host persists its digest with mode 0600. Credentials expire after
90 days and bind the extension origin, exact host origin and Library. Separate
browsers have separate credentials. Disconnect revokes that browser's credential;
authenticated `/web/extensions` DELETE revokes the current Library's extension
credentials. Extension credentials cannot authorize renderer, media, file or
arbitrary query routes. Pairing is rate limited, CORS permits pinned Chromium
extension IDs, and messages retain the existing native schemas and 8 MB limit.
An exhaustive access classification makes new upstream native operations require
an explicit remote-access decision before the host can compile.

After **New Source**, the browser notifies the extension through a credential-free
page message. The background checks the sender against the paired Circé origin
and checks that the host is waiting for that Source. Only then does the existing
cookie API send that Source's session to the original importer. A host poll also
supports connecting from a different device. Session imports without an explicit,
current Library-bound request are rejected. No Chrome profile files are read.
Captures reuse the durable capture queue, Library transfer owner and original
processing pipeline. Host filesystem paths are removed from extension replies.

When no extension is paired, the browser reports that pairing is required;
it no longer automatically opens a separate host sign-in window. The original
desktop sign-in path is unchanged. The owner loaded and paired the Chromium
build, then connected Twitter through the browser. The isolated host imported
the requested session and queued 4,102 live Saves. Actual Chrome capture/dedup,
original image/video delivery and quoted-content identity were checked separately
from fixtures; the full ingest and other Sources remain unverified. Firefox's
native path remains available; remote Firefox
pairing is deferred until its per-install extension-origin behavior is verified.

The browser Library-logo picker uploads one visiting-device image using the same
Library-bound tickets as file import. Main applies the native desktop logo
normalizer and returns Pond's existing 256-pixel PNG data URI. The existing
identity mutation writes portable Library metadata within the mutation scope.
No host path picker, arbitrary file read or Library lifecycle operation is
exposed. The browser document declares the upstream default app icon before
sign-in; authenticated Library reads and logo updates set the tab icon to the
custom Library logo. Reset restores the default. Without a custom logo the tab
icon follows the App Icon color from Settings, since a browser has no Dock icon
for that setting to change.

## Isolation and private access

The launcher requires `POND_SANDBOX`, defaults to the checkout's ignored
`.artifacts/iris-web-sandbox`, and uses Chromium's disposable keychain mode. It
never imports normal Pond sessions. The sandbox owns app-data, Chromium storage,
home/Library, logs and native socket. Explicit host font activation uses the real
OS user Fonts directory; all other Library isolation remains in that profile. Upstream sandbox guards suppress protocol
registration, native-host installation, shortcuts and auto-updates. Circé also
hides every update control (`isCirce()` in the renderer: a visiting browser, or
the host window the launcher opened with `--circe-host`), and browsers cannot
call `updates.*`. Keep the
normal Pond app installed and its Library closed to this development host.

The listener binds `127.0.0.1:4789` by default. `CIRCE_WEB_ORIGIN` and the optional
comma-separated `CIRCE_WEB_ORIGINS` explicitly name accepted origins. A reverse
proxy must preserve Host; each request's Origin must match that Host's configured
origin. HTTPS sessions use Secure cookies. Arbitrary forwarded headers are not
trusted. The development host is privately reachable through Tailscale Serve on
HTTPS port 9443. Same-machine tailnet HTTPS authentication and restart checks
passed; the owner also confirmed access from remote Windows after private
Taildrop delivery of the access-key file. Existing Serve routes were preserved.
Never use Funnel or publicly deploy this development host.

## Upstream and later runtime replacement

At kickoff, origin main/dev/web and upstream/main all matched the exact audited
baseline; upstream drift was zero. `main` is the clean fast-forward-only upstream
mirror. Baseline updates flow upstream/main → main → dev → web. Record the new
SHA and drift before each adoption; run upstream checks before adapting changes,
then rerun the web boundary tests and real browser workflows. Completed features
flow web → dev; bring web current with dev afterward. No Circé commit belongs on
main. Preserve Pond's license, copyright, identifiers and serialized formats.

Removing Electron later means replacing concrete host dependencies behind their
owners: session/harvest windows, utilityProcess workers, card rendering, native
media tools, notifications/dialogs and lifecycle services. Move those ports one
at a time, source by source, with compatibility fixtures and queue recovery tests.
Keep the browser transport stable and preserve a single persistence owner.

## Pond 2.0 and Circé addresses

Fish and MCP settings use the same validated host queries as desktop. Fish
presence and capture navigation cross the authenticated SSE channel; a browser
capture keeps its Library binding and opens Fish in the browser instead of
activating a desktop window. Bluesky public likes use the host's handle connector;
its bookmark sign-in remains an explicit host window. Data Export ZIPs follow the
existing bounded, opaque upload-ticket route before entering Pond's archive reader.

Portless injects the assigned port, local HTTPS origin and private Tailscale
origin before host startup. `web/config` validates each exact origin; it never
accepts wildcard origins or trusts forwarded-host headers. A visiting device may
run a loopback Portless forwarder to the host's Tailscale HTTPS URL. That adapter
validates the short Host/Origin, rewrites them to the exact upstream origin and
streams requests and responses without reading credentials into application code.
The previous `IRIS_WEB_*` environment names and stored protocol namespaces remain
compatible after the Circé rename.

The Circé host retains its accented display name while its Electron fallback
User-Agent uses the ASCII token `Circe`. Chromium's protocol bridge otherwise
rejects renderer requests before they reach `pond://` media handlers. The network
smoke verifies this boundary using an actual generated image in a temporary Library.


## Durable browser transfers and device handoff

`web/transfers.ts` adapts the native durable transfer owner rather than creating a
second queue. Jobs retain their originating Library identity. Ordinary legacy native jobs keep
the desktop path-based retry policy; browser requests and web staging jobs
require an explicit saved Library identity. Browser export jobs
include ZIP packaging and a validated download receipt before reaching Completed;
retry reconstructs only the artifact directory whose Library/kind/device/inode
marker matches that job. A completed job can be downloaded again after reload.
`core/transfer-delivery.ts` registers the resident delivery owner so desktop Retry
uses the same preparation and settlement hooks; desktop download uses native Save
As, while browsers receive authenticated URLs without host paths.

`web/package-import.ts` retains a private raw ZIP hardlink and an atomic expanded
source marker across failure, cancellation and host restart. Unpacking occurs
inside the native job's cancellable operation. Successful jobs retire their owned
source after settlement; failed jobs retain it for Retry. Streaming ZIP64 output
and bounded random-access extraction avoid buffering the entire archive. Each
owner closes its streams and removes only its own partial files. Resource-aware
upload/extraction admission preserves disk headroom instead of imposing the old
256 MiB upload and 1 GiB expansion ceilings. Browser references release uploaded File
bytes while retaining their idempotent ticket and relative name.

Interface zoom belongs to the visiting device; host window flags remain native
preferences. Canvas camera math normalizes CSS interface scale before persisting
world coordinates. Shared dialogs remain within the current viewport at 200% zoom.
The production connection/debug bar is hidden once connected; fixtures are opt-in.

The PWA caches only its reconnect explanation and one public app icon. It does not
replicate the Library or accept offline writes. Navigation network failures and
proxy 5xx responses show the reconnect page; the Mac must be awake and reachable
through Tailscale. A temporary host failure does not pretend that the session has
expired or ask for a new access key.

## Desktop architecture notes

Upstream removed `apps/desktop/ARCHITECTURE.md` in Pond 2.8.6.1. These are the
Circé sections it held.

### Circé browser transport

Source sign-in notices use the Saves feature's existing `saves/pool.ts` entry
for loaded Save reads, following the upstream feature boundary.

The browser's machine pacing uses visiting-device visibility and focus, with
unknown thermal state and a default battery value where those signals are not
available. Native MCP-client detection resolves locally to an empty client list;
it does not inspect the host's installed apps. This keeps shared prompt selection
working without exposing native desktop operations. The native updater module
loads at app readiness only outside an isolated sandbox.

The Circé browser entrypoint installs an HTTP implementation of the renderer
capability boundary before loading the shared application. A separate, opt-in
Electron listener owns authenticated browser queries, media and SyncAction SSE.
Its generic query allowlist excludes Source/provider credential reads, native dialogs and Library
transitions. A dedicated Library transition endpoint currently bridges real bundle
renames; visiting-device files use scoped binary uploads. Electron remains the
single persistence and queue owner. See the
[Circé architecture decision](architecture.md) and
[local runbook](runbook.md) for isolation, origin/session policy and the
remaining platform boundaries. The desktop and browser retain separate transports into the same native owners.

Authenticated Settings can explicitly copy or rotate the native local integration
token for Raycast on the host. This is a host-wide credential: Raycast uses Library
listing and switching operations that scoped search/export tokens cannot perform.
Its existing rotation confirmation remains, and neither Source/provider secrets
nor the general web access key have read endpoints. Bind addresses, CORS and
native API authorization are unchanged. Replay origins cannot call these Settings
operations or receive the integration token.

### Resident enrichment owner

`main/core/enrichment-owner.ts` owns one hidden, sandboxed renderer per active
Library. Its scoped preload permits only the reads, derived writes, media decoding,
progress and validated title mutation needed by the existing enrichment code.
`renderer/enrichment.ts` composes the upstream Save bootstrap, full-pool hydration,
preferences, registry and inference Worker without mounting the application UI.
Visible desktop and browser windows observe coalesced processing status and send
manual tasks or interactive search inference to this owner.

A manual retry persists model-stamp invalidation in main before acknowledging its
scan request. Prior content and vectors remain until replacement. Processing
completion waits for persistence acknowledgement. Worker startup and requests
have deadlines; failure remains visible until the owner is replaced. Intentionally
hidden service pacing retains battery and thermal limits. Sleep stops the owner,
resume recreates it, and explicit quit permanently closes admission. Owner IPC
checks sender, Library and generation; stopping aborts main-owned media work.

Native inference tensors cross IPC as typed arrays. Browser tensors use bounded,
Library-bound upload tickets and `/web/inference`, then the same host owner.
Staging files are consumed after execution or removed after upload failure. Browser
clients never receive model/provider credentials or supply host file paths.

### Library request lifetime and Canvas writes

Pond keeps every call in the Library it started in: it finishes there or fails on
the closed index, and never reaches the Library that opens next. Its own change of
Library stops watching, transfers, the queue and edits first. Chat, routines,
conversions, repairs, the storage guard and the Local API rely on that alone.

Pond knows nothing of browsers, so `main/circe/library-switch/library-access.ts` counts
their requests. A change of Library waits up to 15 seconds for the running ones,
answers new ones with 503 meanwhile, and holds back events for open tabs until the
Library is ready. `change-library.ts` puts that around each change, through one line in
`library-location-guard.ts` and `web/library.ts`, and restarts the enrichment owner.

The web launcher retains its address while replacing an Electron child after a prepared
Library relaunch. It sets `CIRCE_WEB_SUPERVISED=1` so the child requests replacement
with exit code 75. A standalone host, including the Dock app, schedules its own
Electron relaunch after the same shutdown preparation. A new process restores valid
digest-only sessions and has a distinct readiness nonce.

The native history owner publishes revision and committed Undo/Redo availability
after background work as well as ordinary edits. Reads during an in-flight command
retain the last committed availability; a failed write cannot leave a reconnecting
browser with a transient empty snapshot at that revision. Browser keyboard Edit
shortcuts feed the existing surface Undo owner, preserving text-field and Canvas
history. Host-history commands are queued with their acknowledged revision;
out-of-order responses cannot lower it.

`main/circe/watched-folders/` wraps Pond's folder worker and edits: links are followed
before a folder is watched and before each scan, a folder another one replaced is
skipped, and an edit whose folders can't be watched is taken back.

The browser's host-folder chooser exchanges short-lived, session-, Library- and
purpose-bound handles. Display paths do not authorize operations. Main rechecks
canonical containment and directory identity before calling the same native
Library operations; a missing selection cannot open a dialog on the Mac. Browsing
and cancelling do not enter a location transition. Create uses a granted parent
and one validated name; move, backup and restore resolve complete destinations.

An explicit backup restore creates a separately editable Library with a new root
Library ID, preserving Save and organization identities and all other metadata.
Its index cannot reuse rows or sessions from the source. Move and rename preserve
the existing Library ID. Portable backups reject unresolved transaction journals:
their SQLite commit receipts are host-local, so recovery against a fresh index
cannot safely decide whether to roll back a copied journal.

Canvas snapshots carry a host-issued content version outside the portable JSON
format. Both preload and browser transports use `shared/canvas-client.ts` to save
against their last acknowledged snapshot and serialize their own requests. Main
rejects stale content while preserving independent renames. An uncertain write
requires a fresh read before retry; optimistic renderer state never supplies the
expected host version.

### Browser archive replay

`main/web/replay-host.ts` owns per-Save replay grants, their Portless routes,
request cancellation and shutdown. Each grant binds one sanitized archive revision
to a browser session, Library and parent origin. A fresh random origin under
`replay.elkyiem` has separate cookie ancestry from `circe.elkyiem`. Exact-Host
dispatch precedes application authentication and exposes only the fixed viewer,
bootstrap, UI, worker and scoped archive source. It never receives the application
key or a general API capability.

The browser receives a private WARC derivative with captured cookie and
authorization headers and request records removed. Native originals remain
unchanged. `replay-archive.ts` checks indexed files and their revision;
`replay-source.ts` serves bounded byte ranges. `library-response.ts` retains its
Library lease until the actual stream finishes or is cancelled. Grant revocation
aborts reads and waits for file handles before deleting temporary bytes. In-flight
revocations remain owned even after a grant leaves the routing maps.

The typed `browser/replay-worker.ts` uses the replay engine's supported subclass
hooks to pin its source and persisted collection configuration. Read-only engine
APIs and a separate HTTP worker policy apply to fresh and cached replay paths.
`replay-bootstrap.ts` observes current replay documents, frames and open shadow
roots for navigation; it does not poll or grant archived code application access.
The whole replay origin remains untrusted. The shared archive viewer keeps its
native webview on desktop and lazily uses `BrowserArchiveFrame` in browsers.
Parent messages require the current frame, exact origin, generation and schema.
External navigation is a proposal displayed in trusted Circé UI and requires a
user click. Already imported browser cache bytes are not securely erased by
revocation.

### Visiting-device Eagle imports

The browser's folder picker retains relative paths and uploads selected files
through existing Library-bound tickets. `main/web/eagle-import.ts` assembles only
those granted files into a private tree, rejects mixed roots, traversal and
ambiguous names, and waits for all assembly work before failure cleanup.
`core/eagle-library-import.ts` owns the existing native import options, shortcut
policy and paced progress for both IPC and HTTP. Native import progress uses the
authenticated status feed; upload progress remains on the visiting device.
`main/lib/private-work-directories.ts` tracks explicit temporary-directory
ownership for Eagle assembly and replay. Crash cleanup preserves another live
host's directories and all unrecognized or unmarked entries.

### Circé transfer delivery and production browser shell

The native durable transfer store remains the job owner. `web/package-import.ts`
retains an owned raw archive and reconstructible expanded source through retry;
unpacking is part of the cancellable job. `web/transfers.ts` includes packaging
and download receipts before Completed. The resident
`core/transfer-delivery.ts` registration lets native transfer queries reuse those
hooks and save a completed browser artifact through the desktop file picker.
Browser responses contain only authenticated download URLs, never native paths.
Streaming ZIP64 and random-access extraction retain cancellation, disk headroom,
explicit file-handle ownership and identity-checked partial cleanup.

`web/auth.ts` persists only expiring session digests in a mode 0600 file bound to
the current key. A same-Library host replacement preserves login; logout settles
the persisted revocation before acknowledging. Public built assets remain
available while a Library transition closes private request admission.

Circé browser pairing is owned by `main/web/connections.ts` and the ephemeral
`pairing.ts` challenge store. Native Settings or an authenticated browser can
explicitly generate a six-digit code for its exact origin and active Library.
Each code expires after two minutes, permits five attempts globally, and is
consumed synchronously before session persistence. Replacement, cancellation,
issuer disconnect and host shutdown invalidate outstanding grants. Browser
management uses the dedicated authenticated `/web/connections` endpoint;
`webConnections.*` queries are native-only in the generic web allowlist and
hidden from agent operation catalogs. The browser adapter maps the same typed
Settings operations onto that endpoint. Native management uses the configured
primary HTTPS address, falling back to the configured loopback origin.

Remembered browsers receive independent high-entropy HttpOnly credentials with
a fixed 90-day expiry; ordinary/legacy sessions retain twelve hours. Only
digests and connection metadata are persisted. Existing records acquire stable
public UUIDs without exposing digests. Device revocation is durable and closes
its private streams; retry after storage failure rewrites the revoked state.
Revoking an issuer also invalidates its unredeemed codes; already connected
browsers remain independently manageable. Shared `@pond/ui/otp-field` owns
Base UI input behavior and styling only. Circé owns pairing policy, transport,
connection state and Settings controls.

Browser interface zoom is device-local. Canvas normalizes CSS scale into its
physical camera and back into persisted world coordinates. PWA generation emits
manifest/icons and caches only the public reconnect page and 192-pixel icon.
Library data and writes remain online-only. Fixture controls are opt-in; Settings
owns ordinary browser disconnect. An explicit font activation on a Circé host
uses the real OS user Fonts directory, while normal isolated tests keep their
configured home and legacy installations remain removable.

### Upstream feature parity

The browser exposes carousel split operations and Are.na Link conversion through
its explicit query allowlist and the same main-owned operations as preload.
Batch split and Are.na conversion retain their own mutation lifetimes instead of
holding the browser query mutation queue while background pipeline work settles.
Are.na progress uses the authenticated status feed and the same progress IDs as
native subscriptions. Manual sensitivity decisions are protected inside the
host's serialized derived-write boundary, including late classifier writes from
another window; the renderer rechecks after awaiting persistence.

The Download dialog probes links and starts Library downloads through the
generic allowlist. A browser export runs on the host into a private request
directory and arrives as a browser download; a transcript copied to the
clipboard returns as text for the visiting device's own clipboard. Clipboard
links, the export folder name and Reveal resolve locally in the browser.
Carousel-image and GIF-frame thumbnails share the authenticated video endpoint,
which maps `/web/media` addresses back to the indexed original. Library logos
use the same crop source on both transports, and preview mute persists in the
visiting device's viewer preferences.

## Upstream headless server

Pond 2.9 adds `Pond --server` (`apps/desktop/SERVER.md`): the same Electron
process with no window, serving one Library's `/api/v2` over plain HTTP with its
own bearer token, Host and Origin guards. It is separate from Circé's web host:
server mode returns before the web host, the enrichment owner, Watch syncs,
auto-import and Fish routines start. Circé's Library-unavailable check lives in
the shared `buildApiApp`, so both the desktop Local API and the server have it.
Don't point a server and the Circé host at one Library with different app data:
each keeps its own index, the memory lock sits beside that index, so memory
writes from the two aren't serialized, and Fish learning would run in both.

## Pond 2.12 boundaries

- **Folder Custom Order** belongs to the host. The browser keeps the rest of a
  folder's view on the visiting device, reads the order from the host, and sends
  a new order back. View patches merge per entry and field, because Pond sends
  only the fields that changed.
- **Locked Notes** lock and unlock on the host, for the Mac and every paired
  browser at once. Use in a browser counts as activity, so Notes don't lock while
  the Mac itself is idle (`core/note-lock/idle.ts`). Touch ID stays on the Mac.
- **Writes with their own lock** (text covers, Notes, Excerpts) run outside the
  mutation queue in `web/web-write.ts`. They commit through the queue while they
  hold a per-Save lock, so taking the queue first deadlocks with the same work
  started in the Mac's window and freezes every edit. Add new writes of that kind
  to `OWN_LOCK_WRITES`.
- **Excerpt pictures** travel to the host as base64 PNG and are served from
  `/web/media`.
- **Watched folders** are a list with IDs. The browser picks a folder through the
  scoped host chooser and changes one folder at a time by ID.
- **Interface language** is a host setting; a browser that changes it changes the
  Mac too. Text only Circé has stays in English.
- **Sync** (Library sync and Pond Sync) is host-only and hidden in browsers.

## Circé-only features

These live in new files with small hooks into upstream ones, so a sync has
little to merge.

- **Web page text.** The readable text of a website Save's page archive is
  indexed in `save_document_text` beside PDF text
  (`core/document-text/page-text.ts`). A PDF wins when a Save has both. Bump
  `PAGE_TEXT_VERSION` to read every page again.
- **Typed filters.** Upstream removed typed filters from the search box in
  `480c0d078`. Circé brings them back for filter fields only
  (`search/lib/typed-filters.ts`, `bar/lib/typed-filter-plugin.tsx`): a complete
  `key:value` token becomes a filter chip on whitespace, Enter or paste. Keyword
  prefixes such as `title:` and `url:` stay keyword search.
- **Explore theme labels.** Theme names are worked out on the host in
  `core/explore/themes.ts`, over the same Hilbert walk the renderer lays figures
  out by (`pathOrder`, now in `shared/explore-layout.ts`), with the naming shared
  with Review Organization (`core/cluster-labels.ts`). The cache follows the
  stored layout; title and tag changes show within 60 seconds.
- **Page screenshots.** The `capture_page` op runs for generic web Saves only.
  It leases a web window, captures the page 1440 px wide and up to 12,000 px
  tall, and stores it as a `page_screenshot` file. It becomes a custom cover
  thumbnail when the page has no preview image, and the favicon cover is
  dropped while the setting is on. Setting `storage.pageScreenshots`, on by
  default. Older Saves get one when they are refreshed. A new op needs its rank
  in both ordering `CASE`s of `task-queue.ts`, or `finalize` will not wait for it.
- **Intent.** The reason for saving is an ordinary tag in a tag group named
  "Intent", created on the first pick with Recreate, Analyze, Watch and
  Reference (`features/tags/intent`). It is picked in Import from Links and in
  the Save context menu (Set Intent). The group is found by name.
- **Site transcripts.** With `videoDownload.saveTranscripts` (on by default), a
  video Save that is not downloaded gets the site's captions as its
  `transcript`, with `transcriptModel: "captions"`. It runs inside
  `fetch_video_ytdlp` through `runSiteTranscript`, writes no file, never
  installs yt-dlp and never fails a Save.
- **OCR.** `pond-ocr` (`apps/desktop/ocr/main.swift`, built by
  `scripts/build-ocr.mjs` into `resources/bin`) reads PDFs and images with Apple
  Vision as a child process, protocol version 1. The document-text worker runs
  it when a PDF has no usable text layer (empty, or under 40 characters a page)
  and stores the text like a text layer, under version
  `PDF_TEXT_VERSION * 1000 + OCR_TEXT_VERSION`, so old scans are read once and
  ordinary PDFs are not read again. With `storage.searchablePdfCopies` (on by
  default) it also writes `searchable-copy.pdf`, a derived `searchable_pdf` file
  with the text laid invisibly over each page; the original is never replaced.
  For photos, the enrichment router asks the host first
  (`saves.recognizeText`, host-only) and falls back to Florence-2. Without the
  helper, or off macOS, everything behaves as upstream.

