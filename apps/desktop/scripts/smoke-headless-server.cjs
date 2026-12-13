/**
 * Pond 2.9's headless server (`Pond --server`) and the desktop's Connect to Server, end to end:
 * flag and token checks, the Host and Origin guards, auth, the Library it serves, capture of an
 * enqueued link, edits, the single-instance refusal, a clean SIGTERM that keeps its writes, and a
 * desktop Remote Library window that browses, searches and saves into the server.
 */
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const { setTimeout: delay } = require("node:timers/promises");
const { tmpdir } = require("node:os");
const nodePath = require("node:path");
const { app, BrowserWindow, Menu } = require("electron");

const appDir = nodePath.join(__dirname, "..");
const root = mkdtempSync(nodePath.join(tmpdir(), "circe-server-e2e-"));
const serverData = nodePath.join(root, "server-data");
const desktopData = nodePath.join(root, "desktop-data");
const library = nodePath.join(root, "Served.pond");
const nonce = randomUUID().slice(0, 8);
const children = new Set();

process.env.POND_SANDBOX = desktopData;
for (const key of ["CIRCE_WEB", "IRIS_WEB", "POND_SERVER_TOKEN"])
  delete process.env[key];

const timer = setTimeout(() => fail(new Error("Timed out")), 240_000);
function fail(error) {
  console.error("SERVER_E2E_FAILED", error?.stack ?? error);
  for (const child of children) child.kill("SIGKILL");
  app.exit(1);
}
process.once("exit", () => {
  for (const child of children) child.kill("SIGKILL");
  rmSync(root, { recursive: true, force: true });
});

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Starts `Pond --server` as its own process, the way someone runs it on a server. */
function startServer(args, env = {}) {
  const child = spawn(process.execPath, [appDir, "--server", ...args], {
    env: {
      ...process.env,
      POND_SANDBOX: serverData,
      ELECTRON_ENABLE_LOGGING: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.add(child);
  const run = { child, stdout: "", stderr: "" };
  child.stdout.on("data", (chunk) => {
    run.stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    run.stderr += chunk;
  });
  run.exited = new Promise((resolve) => {
    child.once("exit", (code, signal) => {
      children.delete(child);
      resolve({ code, signal });
    });
  });
  return run;
}

async function until(read, label, timeout = 60_000) {
  const started = Date.now();
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error(`Timed out: ${label}`);
    await delay(150);
  }
}

async function exitOf(run, label, timeout = 30_000) {
  const result = await Promise.race([run.exited, delay(timeout, null)]);
  assert.ok(result, `${label} did not exit. ${run.stdout}${run.stderr}`);
  return result;
}

/** Plain HTTP with full control of Host and Origin, which `fetch` won't let a caller set. */
function request(port, path, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const sent = {};
    if (payload) sent["content-type"] = "application/json";
    Object.assign(sent, headers);
    const outgoing = http.request(
      {
        host: "127.0.0.1",
        port,
        path: `/api/v2${path}`,
        method,
        headers: sent,
      },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          text += chunk;
        });
        response.on("end", () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Thumbnails and files aren't JSON.
          }
          resolve({
            status: response.statusCode,
            headers: response.headers,
            json,
            text,
          });
        });
      },
    );
    outgoing.once("error", reject);
    if (payload) outgoing.write(payload);
    outgoing.end();
  });
}

/** A page on this machine for the server to fetch, so the test needs no network. */
async function startPage(title) {
  const port = await freePort();
  const server = http.createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(
      `<!doctype html><html><head><title>${title}</title><meta name="description" content="Served for the headless server test."></head><body><h1>${title}</h1><p>Plain words for capture.</p></body></html>`,
    );
  });
  await new Promise((resolve) => {
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${port}/page-${nonce}`,
    close: () => server.close(),
  };
}

async function flagChecks() {
  const cases = [
    [["--mcp"], {}, 2, "Use --server or --mcp, not both."],
    [["--host", "0.0.0.0"], {}, 2, "pass --allow-host"],
    [["--port", "70000"], {}, 2, "--port needs a number from 1 to 65535."],
    [["--library"], {}, 2, "--library needs a value."],
    [
      ["--library", library, "--port", String(await freePort())],
      { POND_SERVER_TOKEN: "too-short" },
      1,
      "POND_SERVER_TOKEN must be at least 32 characters.",
    ],
  ];
  for (const [args, env, code, message] of cases) {
    const run = startServer(args, env);
    const result = await exitOf(run, args.join(" "));
    assert.equal(result.code, code, `${args.join(" ")}: ${run.stderr}`);
    assert.ok(run.stderr.includes(message), `${args.join(" ")}: ${run.stderr}`);
  }
  return cases.length;
}

async function serverChecks() {
  const port = await freePort();
  const args = [
    "--library",
    library,
    "--port",
    String(port),
    "--allow-host",
    "pond.test",
    "--allow-origin",
    "https://allowed.test",
  ];
  const first = startServer(args);
  await until(
    () => first.stdout.includes(`API: http://127.0.0.1:${port}/api/v2/`),
    "server listening",
  );
  assert.ok(
    first.stdout.includes(`Circé server is serving ${library}`),
    first.stdout,
  );
  assert.ok(existsSync(library), "--library creates a missing Library");
  // The server prints where it keeps its token: `server-token` in its own app data.
  const tokenFile = nodePath.join(serverData, "app-data", "server-token");
  assert.ok(
    first.stdout.includes(`Token: created in ${tokenFile}`),
    first.stdout,
  );
  assert.equal(statSync(tokenFile).mode & 0o777, 0o600);
  const token = readFileSync(tokenFile, "utf8").trim();
  assert.ok(token.length >= 32);
  const auth = { authorization: `Bearer ${token}` };

  // Only app/info answers without the token, and it never offers an MCP command to a remote caller.
  const info = await request(port, "/app/info");
  assert.equal(info.status, 200);
  assert.equal(info.json.data.name, "pond");
  assert.equal(info.json.data.mcp, undefined);
  assert.equal((await request(port, "/library/info")).status, 401);
  assert.equal(
    (
      await request(port, "/library/info", {
        headers: {
          authorization: "Bearer wrong-token-0123456789abcdef0123456789",
        },
      })
    ).status,
    401,
  );
  const served = await request(port, "/library/info", { headers: auth });
  assert.equal(served.status, 200, served.text);
  const { libraryId } = served.json.data;
  assert.ok(libraryId);

  // The Host guard stops DNS rebinding; named hosts pass.
  const rebinding = await request(port, "/library/info", {
    headers: { ...auth, host: "evil.example" },
  });
  assert.equal(rebinding.status, 403);
  assert.equal(rebinding.json.error.code, "forbidden");
  assert.equal(
    (
      await request(port, "/library/info", {
        headers: { ...auth, host: `pond.test:${port}` },
      })
    ).status,
    200,
  );

  // Browsers are refused unless their origin was named at start.
  const foreign = await request(port, "/library/info", {
    headers: { ...auth, origin: "https://evil.example" },
  });
  assert.equal(foreign.status, 403);
  const named = await request(port, "/library/info", {
    headers: { ...auth, origin: "https://allowed.test" },
  });
  assert.equal(named.status, 200);
  assert.equal(
    named.headers["access-control-allow-origin"],
    "https://allowed.test",
  );
  const preflight = await request(port, "/library/info", {
    method: "OPTIONS",
    headers: {
      origin: "https://allowed.test",
      "access-control-request-method": "GET",
      "access-control-request-headers": "authorization",
    },
  });
  assert.equal(preflight.status, 204);

  // The server stays on the Library it started with.
  for (const path of ["/library/switch", "/library/recent"])
    assert.equal(
      (
        await request(port, path, {
          method: path.endsWith("switch") ? "POST" : "GET",
          headers: auth,
          body: path.endsWith("switch") ? { path: root } : undefined,
        })
      ).status,
      404,
      path,
    );

  // A link sent to the server is fetched by the server.
  const title = `E2E Server Page ${nonce}`;
  const page = await startPage(title);
  const queued = await request(port, "/enqueue", {
    method: "POST",
    headers: auth,
    body: { url: page.url },
  });
  assert.equal(queued.status, 200, queued.text);
  assert.equal(queued.json.data.created, true);
  const { id } = queued.json.data;
  const again = await request(port, "/enqueue", {
    method: "POST",
    headers: auth,
    body: { url: page.url },
  });
  assert.deepEqual([again.json.data.id, again.json.data.created], [id, false]);
  const captured = await until(
    async () => {
      const reply = await request(port, `/saves/info?id=${id}`, {
        headers: auth,
      });
      return reply.json?.data?.status === "complete" ? reply.json.data : null;
    },
    "server captured the page",
    90_000,
  );
  page.close();
  assert.equal(captured.title, title);
  const status = await request(port, `/saves/status?ids=${id}`, {
    headers: auth,
  });
  assert.equal(status.status, 200, status.text);
  const listed = await request(port, "/saves/get?limit=10", { headers: auth });
  assert.ok(listed.json.data.some((save) => save.id === id));

  // Edits pinned to another Library are refused; the served one is edited.
  const note = `Written over the server API ${nonce}`;
  const mismatch = await request(port, "/saves/note", {
    method: "POST",
    headers: auth,
    body: { id, note, libraryId: "not-this-library" },
  });
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.json.error.code, "library_mismatch");
  const edited = await request(port, "/saves/note", {
    method: "POST",
    headers: auth,
    body: { id, note, libraryId },
  });
  assert.equal(edited.status, 200, edited.text);
  const text = await request(port, `/saves/text?id=${id}`, { headers: auth });
  assert.ok(JSON.stringify(text.json.data).includes(note), text.text);

  // One server per data folder: a second start explains how to run both.
  const second = startServer([
    "--library",
    library,
    "--port",
    String(await freePort()),
  ]);
  const secondExit = await exitOf(second, "second server");
  assert.equal(secondExit.code, 1);
  assert.ok(
    second.stderr.includes("Circé is already running with this data folder"),
    second.stderr,
  );

  // SIGTERM quits the way the app does, so the edit is still there after a restart.
  first.child.kill("SIGTERM");
  const stopped = await exitOf(first, "SIGTERM");
  assert.equal(stopped.code, 0, first.stderr);
  const restarted = startServer(args);
  await until(
    () => restarted.stdout.includes(`API: http://127.0.0.1:${port}/api/v2/`),
    "server restarted",
  );
  assert.ok(
    restarted.stdout.includes(`Token: read from ${tokenFile}`),
    restarted.stdout,
  );
  const kept = await request(port, `/saves/text?id=${id}`, { headers: auth });
  assert.ok(JSON.stringify(kept.json.data).includes(note), kept.text);
  return { port, token, id, title, server: restarted, libraryId };
}

async function remoteLibraryChecks({ port, token, title }) {
  const item = await until(() => {
    const libraryMenu = Menu.getApplicationMenu()?.items.find(
      (entry) => entry.label === "Library",
    );
    return libraryMenu?.submenu?.items.find(
      (entry) => entry.label === "Connect to Server",
    );
  }, "Connect to Server menu item");
  item.click();
  const window = await until(
    () =>
      BrowserWindow.getAllWindows().find((entry) =>
        entry.webContents.getURL().includes("remote-library.html"),
      ),
    "Remote Library window",
  );
  const run = (script) => window.webContents.executeJavaScript(script);
  const waitFor = async (script, label, timeout) => {
    try {
      return await until(
        () => run(`Boolean(${script})`).catch(() => false),
        label,
        timeout,
      );
    } catch (error) {
      const text = await run("document.body.innerText").catch(() => "");
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}. The window shows: ${text}`,
        { cause: error },
      );
    }
  };
  await waitFor("document.querySelector('form')", "connect form");
  const fill = (label, value) =>
    run(`(() => {
      const label = [...document.querySelectorAll("label")].find((entry) => entry.textContent.trim() === ${JSON.stringify(label)});
      const input = document.getElementById(label.htmlFor);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    })()`);

  // A wrong token is reported, not stored.
  await fill("Address", `127.0.0.1:${port}`);
  await fill("Token", "wrong-token-0123456789abcdef0123456789");
  await run("document.querySelector('form').requestSubmit()");
  await waitFor(
    `document.body.innerText.includes("The server didn't accept that token.") && Boolean(document.querySelector("form"))`,
    "wrong token message",
  );

  await fill("Token", token);
  await run("document.querySelector('form').requestSubmit()");
  await waitFor(
    `document.body.innerText.includes(${JSON.stringify(title)})`,
    "server Saves listed",
    30_000,
  );

  // Saving a link through the window lands in the server's Library.
  const page = await startPage(`E2E Remote Save ${nonce}`);
  await run(`(() => {
    const input = document.querySelector('input[aria-label="Link to Save"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(page.url)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.form.requestSubmit();
    return true;
  })()`);
  await waitFor(
    'document.body.innerText.includes("The server is fetching it now")',
    "remote save accepted",
    20_000,
  );
  const remoteSave = await until(async () => {
    const reply = await request(port, "/saves/get?limit=20", {
      headers: { authorization: `Bearer ${token}` },
    });
    return reply.json?.data?.find((save) => save.url === page.url) ?? null;
  }, "remote save on the server");
  page.close();
  // The token stays in the main process: nothing in the page holds it.
  assert.equal(
    await run(
      `document.documentElement.outerHTML.includes(${JSON.stringify(token)})`,
    ),
    false,
  );
  window.close();
  return { connected: true, savedThroughWindow: Boolean(remoteSave.id) };
}

let started = false;
app.on("browser-window-created", () => {
  if (started) return;
  started = true;
  void (async () => {
    try {
      const flags = await flagChecks();
      const server = await serverChecks();
      const remote = await remoteLibraryChecks(server);
      server.server.child.kill("SIGTERM");
      assert.equal((await exitOf(server.server, "final SIGTERM")).code, 0);
      console.log(
        "SERVER_E2E_PASSED",
        JSON.stringify({ flags, captured: server.id, ...remote }),
      );
      clearTimeout(timer);
      app.quit();
    } catch (error) {
      fail(error);
    }
  })();
});

import("../out/main/index.js").catch(fail);
