const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { syncBuiltinESMExports } = require("node:module");
const { setTimeout: delay } = require("node:timers/promises");
const {
  app,
  BrowserWindow,
  dialog,
  powerMonitor,
  session,
  shell,
} = require("electron");
const {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} = require("node:fs");
const { homedir, tmpdir } = require("node:os");
const nodePath = require("node:path");
const JSZip = require("jszip");
const { verifyUpstreamParity } = require("./upstream-parity-cases.cjs");
const { verifySharedFeatures } = require("./e2e/shared-cases.cjs");
const { liveCases, optionalLiveCases } = require("./e2e/live-cases.cjs");
/** `pnpm e2e:live` runs only the live scenarios: real binaries and provider APIs. */
const LIVE = process.env.CIRCE_E2E_LIVE === "1";
const {
  transferFixtures,
  verify231Parity,
} = require("./upstream-231-parity-cases.cjs");
const sandbox = mkdtempSync(nodePath.join(tmpdir(), "pond-upstream-parity-"));
const evidence = nodePath.resolve(
  "../../.artifacts/web-verification/upstream-231",
);
mkdirSync(evidence, { recursive: true, mode: 0o700 });
// This finite smoke test owns one temporary app and its HTTP transport, with no watch process.
process.env.POND_SANDBOX = sandbox;
process.env.CIRCE_WEB = "1";
process.env.CIRCE_WEB_PORT = "4793";
process.env.CIRCE_WEB_ORIGIN = "http://127.0.0.1:4793";
process.env.CIRCE_LOCAL_API_PORT = "4794";
const origin = "http://127.0.0.1:4793";
const libraryRoot = nodePath.join(sandbox, "home", "Pond", "My Pond.pond");
const jobsFile = nodePath.join(
  sandbox,
  "app-data",
  "transfer-jobs",
  "jobs.json",
);
// The fixture uses bundled media and must not download a tool in a background cron.
mkdirSync(nodePath.join(sandbox, "app-data", "bin"), { recursive: true });
writeFileSync(
  nodePath.join(sandbox, "app-data", "bin", ".yt-dlp-last-check"),
  new Date().toISOString(),
);
/** Native dialogs and Finder are replaced so live runs stay unattended; the real queries still run. */
const native = {
  exportFolder: nodePath.join(sandbox, "exports"),
  revealed: [],
  downloads: [],
  completed: new Set(),
  /** Folders the next desktop folder pickers answer with, in order. */
  folderChoices: [],
};
if (LIVE) {
  mkdirSync(native.exportFolder, { recursive: true });
  // Reuse a yt-dlp Pond already installed; without one, Pond downloads it from GitHub.
  const installed = [
    nodePath.resolve("../../.artifacts/iris-web-sandbox/app-data/bin/yt-dlp"),
    nodePath.join(homedir(), "Library/Application Support/Pond/bin/yt-dlp"),
  ].find((path) => existsSync(path));
  if (installed) {
    copyFileSync(
      installed,
      nodePath.join(sandbox, "app-data", "bin", "yt-dlp"),
    );
    chmodSync(nodePath.join(sandbox, "app-data", "bin", "yt-dlp"), 0o755);
  } else
    rmSync(nodePath.join(sandbox, "app-data", "bin", ".yt-dlp-last-check"));
  console.log("E2E_LIVE_YTDLP", installed ?? "download");
  dialog.showOpenDialog = async () => ({
    canceled: false,
    filePaths: [native.exportFolder],
  });
  shell.showItemInFolder = (path) => native.revealed.push(path);
} else {
  // The Share Page export asks for a folder; answer only that prompt so the
  // parity run stays unattended. Every other picker keeps the real dialog.
  const showOpenDialog = dialog.showOpenDialog.bind(dialog);
  dialog.showOpenDialog = async (...args) => {
    if (args.at(-1)?.title === "Export Share Page") {
      mkdirSync(native.exportFolder, { recursive: true });
      return { canceled: false, filePaths: [native.exportFolder] };
    }
    // A scenario that imports a folder queues it before it opens the picker.
    if (
      native.folderChoices.length > 0 &&
      args.at(-1)?.properties?.includes("openDirectory")
    )
      return { canceled: false, filePaths: [native.folderChoices.shift()] };
    return showOpenDialog(...args);
  };
  shell.showItemInFolder = (path) => native.revealed.push(path);
}
mkdirSync(nodePath.join(sandbox, "app-data", "transfer-jobs"), {
  recursive: true,
});
writeFileSync(jobsFile, JSON.stringify(transferFixtures(libraryRoot)));
// Pond stops reading photos while the Mac is hot or short of memory, which other work on it can cause.
powerMonitor.getCurrentThermalState = () => "nominal";
const { execFile } = childProcess;
childProcess.execFile = Object.defineProperties(
  (file, args, ...rest) =>
    args?.includes?.("kern.memorystatus_vm_pressure_level")
      ? rest.at(-1)(null, "1")
      : execFile(file, args, ...rest),
  // Keeps the form util.promisify uses.
  Object.getOwnPropertyDescriptors(execFile),
);
syncBuiltinESMExports();
let running = false;
const timer = setTimeout(() => {
  console.error("UPSTREAM_PARITY_TIMEOUT");
  app.exit(1);
}, 600_000);
process.once("exit", () => rmSync(sandbox, { recursive: true, force: true }));
function driver(win) {
  const contents = win.webContents;
  contents.setBackgroundThrottling(false);
  const run = (expression) => contents.executeJavaScript(expression, true);
  const waitFor = async (expression, timeout = 20_000) => {
    const start = Date.now();
    while (!(await run(expression))) {
      if (Date.now() - start > timeout)
        throw new Error(`Timed out: ${expression}`);
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
    }
  };
  const click = async (selector, clickCount = 1, button = "left") => {
    win.show();
    win.focus();
    contents.focus();
    await waitFor("document.hasFocus()");
    await waitFor(
      `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
    );
    await run(
      `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`,
    );
    // A page that is still loading can move the target away again, so scroll it back on every check.
    await waitFor(
      `(() => { const node=document.querySelector(${JSON.stringify(selector)});const r=node.getBoundingClientRect();if (node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))) return true;node.scrollIntoView({block:'center',behavior:'instant'});return false;})()`,
    ).catch(async (/** @type {unknown} */ error) => {
      // Name what covers the target, so a timeout says what to wait for.
      const cover = await run(
        `(() => { const node=document.querySelector(${JSON.stringify(selector)});const r=node.getBoundingClientRect();const top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return JSON.stringify({rect:[r.x,r.y,r.width,r.height],viewport:[innerWidth,innerHeight],top:top?.outerHTML.slice(0,300)}); })()`,
      ).catch(() => "unknown");
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}\nCovered by: ${cover}`,
      );
    });
    await run(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    );
    let point = await run(
      `(() => { const node=document.querySelector(${JSON.stringify(selector)});node.scrollIntoView({block:'center'});const r=node.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`,
    );
    contents.sendInputEvent({ type: "mouseMove", ...point });
    await run(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    );
    // Pages that finish loading above the target (Settings sections since Pond 2.8.3.1)
    // can still move it, so re-measure until the centre point lands on the target.
    const locate = `(() => {const node=document.querySelector(${JSON.stringify(selector)});const r=node.getBoundingClientRect();const x=Math.round(r.x+r.width/2);const y=Math.round(r.y+r.height/2);if (node.contains(document.elementFromPoint(x,y))) return {x,y};node.scrollIntoView({block:'center',behavior:'instant'});return null;})()`;
    const deadline = Date.now() + 20_000;
    point = await run(locate);
    while (!point) {
      if (Date.now() > deadline)
        throw new Error(`Timed out: ${selector} under the pointer`);
      await run(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      );
      point = await run(locate);
    }
    contents.sendInputEvent({
      type: "mouseDown",
      ...point,
      button,
      clickCount,
    });
    contents.sendInputEvent({
      type: "mouseUp",
      ...point,
      button,
      clickCount,
    });
    // insertText skips the input queue, so typing straight after a click could land before the click moved focus.
    await settle();
  };
  const snapshot = async (name) => {
    await run(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    );
    writeFileSync(
      nodePath.join(evidence, `${name}.png`),
      (await contents.capturePage()).toPNG(),
    );
    writeFileSync(
      nodePath.join(evidence, `${name}.txt`),
      await run("document.body.innerText"),
    );
  };

  /** Answers the browser's real folder chooser that `action` opens with a folder on this device. */
  const chooseFolder = async (path, action) => {
    const api = contents.debugger;
    const attached = api.isAttached();
    if (!attached) api.attach("1.3");
    let listener;
    let timer;
    try {
      await api.sendCommand("Page.enable");
      await api.sendCommand("Page.setInterceptFileChooserDialog", {
        enabled: true,
      });
      const opened = new Promise((resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("The folder chooser did not open.")),
          20_000,
        );
        listener = (_event, method, params) => {
          if (method === "Page.fileChooserOpened") resolve(params);
        };
        api.on("message", listener);
      });
      const [, chooser] = await Promise.all([action(), opened]);
      const node = await api.sendCommand("DOM.describeNode", {
        backendNodeId: chooser.backendNodeId,
      });
      assert.ok(
        node.node.attributes.includes("webkitdirectory"),
        "The browser must open a folder chooser.",
      );
      await api.sendCommand("DOM.setFileInputFiles", {
        backendNodeId: chooser.backendNodeId,
        files: [path],
      });
    } finally {
      clearTimeout(timer);
      if (listener) api.removeListener("message", listener);
      await api
        .sendCommand("Page.setInterceptFileChooserDialog", { enabled: false })
        .catch(() => {});
      if (!attached) api.detach();
    }
  };
  const press = async (keyCode) => {
    contents.sendInputEvent({ type: "keyDown", keyCode });
    contents.sendInputEvent({ type: "keyUp", keyCode });
  };
  /** Lets the page handle queued input; capped, since a navigation can leave the page's script unanswered. */
  const settle = () =>
    Promise.race([
      run("new Promise(resolve=>setTimeout(resolve,50))").catch(() => {}),
      delay(500),
    ]);
  /** Moves the native pointer to a viewport point, for hover-only controls. */
  const hover = async ({ x, y }) => {
    contents.sendInputEvent({ type: "mouseMove", x, y });
    await settle();
  };
  /**
   * Presses at `from`, moves to `to` in steps with the button held, and releases, like a marquee drag.
   * Someone using the Mac meanwhile must not change the result: their pointer is kept out of the window,
   * and a drag the app cancels because the window lost focus starts again.
   */
  const drag = async (from, to, steps = 16) => {
    let lostFocus;
    const onBlur = () => {
      lostFocus = true;
    };
    win.setIgnoreMouseEvents(true);
    win.on("blur", onBlur);
    try {
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        win.show();
        win.focus();
        contents.focus();
        await waitFor("document.hasFocus()");
        lostFocus = false;
        await hover(from);
        contents.sendInputEvent({
          type: "mouseDown",
          ...from,
          button: "left",
          clickCount: 1,
        });
        for (let step = 1; step <= steps; step += 1) {
          contents.sendInputEvent({
            type: "mouseMove",
            x: Math.round(from.x + ((to.x - from.x) * step) / steps),
            y: Math.round(from.y + ((to.y - from.y) * step) / steps),
            modifiers: ["leftButtonDown"],
          });
          await settle();
        }
        contents.sendInputEvent({
          type: "mouseUp",
          ...to,
          button: "left",
          clickCount: 1,
        });
        await settle();
        if (!lostFocus) return;
      }
    } finally {
      win.off("blur", onBlur);
      win.setIgnoreMouseEvents(false);
    }
  };
  return {
    run,
    waitFor,
    click,
    hover,
    drag,
    snapshot,
    press,
    chooseFolder,
    type: (text) => contents.insertText(text),
  };
}
async function seedNative(run, path, fixture) {
  const zip = await JSZip.loadAsync(readFileSync(path));
  const query = (name, params = {}) =>
    run(`window.pond.query(${JSON.stringify(name)},${JSON.stringify(params)})`);
  const folder = await query("folders.create", {
    name: fixture.folders[0].name,
  });
  for (const row of fixture.saves) {
    const filePaths = [];
    const staging = nodePath.join(sandbox, row.id);
    mkdirSync(staging, { recursive: true });
    for (const file of row.files) {
      const entry = fixture.exportedFiles.find(
        (entry) => entry.saveId === row.id && entry.sourcePath === file.path,
      );
      const destination = nodePath.join(staging, file.path);
      writeFileSync(
        destination,
        await zip.file(entry.path).async("nodebuffer"),
      );
      filePaths.push(destination);
    }
    const created = await query("saves.createManual", {
      title: row.title,
      note: row.notes ?? undefined,
      filePaths,
    });
    if (!created.ok) throw new Error(JSON.stringify(created));
    const before = await query("saves.get", { id: created.id });
    const patch = {
      source: row.source,
      sourceId: row.sourceId,
      url: row.url,
      rawJson: row.rawJson,
      status: "complete",
    };
    const previous = Object.fromEntries(
      Object.keys(patch).map((key) => [key, before[key]]),
    );
    await run(
      `window.pond.tx(${JSON.stringify({ kind: "update", model: "save", id: created.id, patch, before: previous })})`,
    );
    await query("tags.setForSave", {
      saveId: created.id,
      tags: row.tags,
    });
    if (row.folderIds.length)
      await query("folders.addSaves", {
        folderId: folder.id,
        saveIds: [created.id],
      });
  }
  return { ok: true };
}
async function verifyBrowser() {
  const browser = new BrowserWindow({
    width: 1280,
    height: 900,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      partition: "upstream-parity-browser",
    },
  });
  const key = readFileSync(
    nodePath.join(sandbox, "web-access-key"),
    "utf8",
  ).trim();
  const login = await fetch(`${origin}/web/session`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ key }),
  });
  assert.equal(login.status, 200);
  const { libraryId } = await login.json();
  const cookie = login.headers.get("set-cookie").split(";")[0];
  await browser.webContents.session.cookies.set({
    url: origin,
    name: "iris_session",
    value: cookie.slice(cookie.indexOf("=") + 1),
    httpOnly: true,
    sameSite: "strict",
  });
  const headers = {
    origin,
    cookie,
    "content-type": "application/json",
    "x-iris-library": libraryId,
  };
  session
    .fromPartition("upstream-parity-browser")
    .on("will-download", (_event, item) => {
      const path = nodePath.join(
        sandbox,
        "browser-downloads",
        item.getFilename(),
      );
      mkdirSync(nodePath.join(sandbox, "browser-downloads"), {
        recursive: true,
      });
      item.setSavePath(path);
      native.downloads.push(path);
      item.once("done", (_done, state) => {
        if (state === "completed") native.completed.add(path);
      });
    });
  await browser.loadURL(origin);
  const controls = driver(browser);
  await controls.waitFor(
    "Boolean(window.pond && document.querySelector('[data-slot=window]'))",
  );
  assert.equal(
    (await controls.run("window.pond.appInfo()")).platform,
    "browser",
  );
  try {
    if (LIVE)
      return {
        live: await verifySharedFeatures({
          ...controls,
          directory: evidence,
          mode: "web",
          cases: [...liveCases, ...optionalLiveCases()],
          native,
        }),
      };
    const features = await verifySharedFeatures({
      ...controls,
      directory: evidence,
      mode: "web",
      native,
      root: libraryRoot,
    });
    const previous = await verifyUpstreamParity({
      ...controls,
      directory: evidence,
      mode: "web",
      importPackage: async (path) => {
        const uploaded = await fetch(`${origin}/web/upload`, {
          method: "PUT",
          headers: {
            ...headers,
            "content-type": "application/octet-stream",
            "x-iris-filename": encodeURIComponent("parity.pondpack.zip"),
          },
          body: readFileSync(path),
        });
        assert.equal(uploaded.status, 200);
        const { token } = await uploaded.json();
        const imported = await fetch(`${origin}/web/files`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            name: "saves.importPackage",
            params: { paths: [token] },
          }),
        });
        assert.equal(imported.status, 200, await imported.clone().text());
        return imported.json();
      },
    });
    return {
      features,
      ...previous,
      ...(await verify231Parity({
        ...controls,
        mode: "web",
        root: libraryRoot,
        jobsFile,
        directory: evidence,
      })),
    };
  } catch (error) {
    await controls.snapshot("web-failed");
    throw error;
  }
}
app.on("web-contents-created", (_, contents) => {
  contents.on("did-finish-load", () => {
    if (running || !contents.getURL().endsWith("index.html")) return;
    running = true;
    void verifyParity(contents);
  });
});

async function verifyParity(contents) {
  const controls = driver(BrowserWindow.fromWebContents(contents));
  try {
    await controls.waitFor(
      "Boolean(document.querySelector('[data-slot=window]'))",
    );
    await controls.run(
      "window.pond.query('settings.setPrefs',{setup:{version:1},notices:{seen:['fish-intro','arena-links-web-pages','split-carousels','instagram-collections']}})",
    );
    await controls.run("window.pond.query('settings.setOnboarded',{})");
    const reloaded = new Promise((resolve) => {
      contents.once("did-finish-load", resolve);
    });
    contents.reload();
    await reloaded;
    await controls.waitFor(
      "Boolean(document.querySelector('[data-slot=window]')) && !document.querySelector('[role=dialog]')",
    );
    if (LIVE) {
      const desktop = {
        live: await verifySharedFeatures({
          ...controls,
          directory: evidence,
          mode: "desktop",
          cases: [...liveCases, ...optionalLiveCases()],
          native,
        }),
      };
      const web = await verifyBrowser();
      assert.deepEqual(web, desktop);
      console.log("DESKTOP_WEB_LIVE_PASSED", JSON.stringify({ desktop, web }));
      clearTimeout(timer);
      app.quit();
      return;
    }
    const features = await verifySharedFeatures({
      ...controls,
      directory: evidence,
      mode: "desktop",
      native,
      root: libraryRoot,
    });
    const previous = await verifyUpstreamParity({
      ...controls,
      directory: evidence,
      mode: "desktop",
      importPackage: (path, fixture) => seedNative(controls.run, path, fixture),
    });
    const desktop = {
      features,
      ...previous,
      ...(await verify231Parity({
        ...controls,
        mode: "desktop",
        root: libraryRoot,
        jobsFile,
        directory: evidence,
      })),
    };
    const web = await verifyBrowser();
    assert.deepEqual(web, desktop);
    console.log("DESKTOP_WEB_PARITY_PASSED", JSON.stringify({ desktop, web }));
    clearTimeout(timer);
    app.quit();
  } catch (error) {
    await controls.snapshot("desktop-failed");
    console.error("UPSTREAM_PARITY_FAILED", error);
    clearTimeout(timer);
    app.exit(1);
  }
}
function fail(error) {
  console.error(error);
  app.exit(1);
}

// Run with the same app path as the development host (apps/desktop), so main
// finds sibling build output such as packages/share-page/dist the way it does there.
app.setAppPath(nodePath.resolve(__dirname, ".."));
import("../out/main/index.js").catch(fail);
