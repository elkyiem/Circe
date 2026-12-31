import { DEFAULT_PREFS } from "@pond/schema";
import { afterEach, expect, it, vi } from "vitest";
import { errorCopy } from "@/shared/lib/error-copy";
import { version } from "../../../../package.json";
import { installBrowserAdapter } from "./adapter";
import type { BrowserDevice, HostEventStream } from "./adapter";

type HostEventListener = (event: MessageEvent<string>) => void;

/** The host's event stream; tests dispatch the events the host would send. */
class BrowserEvents implements HostEventStream {
  static latest: BrowserEvents | null = null;
  onerror: ((event: Event) => void) | null = null;
  private readonly listeners = new Map<string, Set<HostEventListener>>();
  constructor() {
    BrowserEvents.latest = this;
  }
  addEventListener(type: string, listener: HostEventListener): void {
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }
  removeEventListener(type: string, listener: HostEventListener): void {
    this.listeners.get(type)?.delete(listener);
  }
  dispatchEvent(event: MessageEvent<string>): void {
    for (const listener of this.listeners.get(event.type) ?? [])
      listener(event);
  }
  close(): void {}
}

/** A visiting device whose host answers through the test's handler. */
function visitingDevice(
  host: (path: string, init?: RequestInit) => Promise<Response>,
  notifications?: BrowserDevice["notifications"],
): BrowserDevice {
  return {
    fetch: async (input, init) => host(String(input), init),
    events: () => new BrowserEvents(),
    notifications,
  };
}

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  localStorage.clear();
  delete document.documentElement.dataset.runtime;
  delete document.documentElement.dataset.hostPlatform;
  BrowserEvents.latest = null;
});

it("receives background repair history and serializes browser Undo with the acknowledged revision", async () => {
  const firstBegan = Promise.withResolvers<void>();
  const releaseFirst = Promise.withResolvers<void>();
  const requests: Array<{ kind: string; revision: number }> = [];
  const device = visitingDevice(async (path, init) => {
    if (path === "/web/capabilities")
      return Response.json({ host: { platform: "darwin" } });
    if (path === "/web/query") {
      const input = JSON.parse(String(init?.body));
      if (input.name === "settings.getPrefs")
        return Response.json(DEFAULT_PREFS);
      if (input.name === "library.info")
        return Response.json(
          { path: "/library", icon: null },
          { headers: { "x-iris-history": "6" } },
        );
    }
    if (path === "/web/history") {
      if (!init?.body)
        return Response.json({ revision: 0, canUndo: false, canRedo: false });
      const input = JSON.parse(String(init.body));
      requests.push(input);
      if (requests.length === 1) {
        firstBegan.resolve();
        await releaseFirst.promise;
      }
      return Response.json({
        revision: input.revision + 1,
        canUndo: requests.length < 2,
        canRedo: true,
      });
    }
    throw new Error(`Unexpected host request: ${path}`);
  });
  await installBrowserAdapter("repair-history-test", device);
  await expect(window.pond.undo()).resolves.toMatchObject({
    ok: false,
    canUndo: false,
  });
  expect(requests).toEqual([]);
  const events = BrowserEvents.latest;
  if (!events) throw new Error("Missing host event connection");
  events.dispatchEvent(
    new MessageEvent("history", {
      data: JSON.stringify({ revision: 7, canUndo: true, canRedo: false }),
    }),
  );
  events.dispatchEvent(
    new MessageEvent("history", {
      data: JSON.stringify({ revision: 6, canUndo: false, canRedo: false }),
    }),
  );
  await window.pond.query("library.info", {});
  const first = window.pond.undo();
  await firstBegan.promise;
  const second = window.pond.undo();
  expect(requests).toEqual([{ kind: "undo", revision: 7 }]);
  releaseFirst.resolve();
  await Promise.all([first, second]);
  expect(requests).toEqual([
    { kind: "undo", revision: 7 },
    { kind: "undo", revision: 8 },
  ]);
  await expect(window.pond.undo()).resolves.toMatchObject({
    ok: false,
    canUndo: false,
  });
  expect(requests).toHaveLength(2);
});

it("keeps native client detection and unavailable thermal telemetry on the visiting device", async () => {
  const queries: Array<string> = [];
  const device = visitingDevice(async (path, init) => {
    if (path === "/web/capabilities")
      return Response.json({ host: { platform: "darwin" } });
    if (path === "/web/history")
      return Response.json({ revision: 0, canUndo: false, canRedo: false });
    if (path !== "/web/query" || !init?.body)
      throw new Error(`Unexpected browser request: ${path}`);
    const { name } = JSON.parse(String(init.body));
    queries.push(name);
    switch (name) {
      case "settings.getPrefs":
        return Response.json(DEFAULT_PREFS);
      case "saves.sidebarCounts":
        return Response.json({ library: 4 });
      case "accounts.list":
        return Response.json({ accounts: [] });
      case "sources.extensionLastSeen":
        return Response.json({ at: null });
      default:
        throw new Error(`Unexpected host query: ${name}`);
    }
  });
  await installBrowserAdapter("browser-capability-test", device);
  await expect(window.pond.machinePace()).resolves.toEqual({
    thermal: "unknown",
    onBattery: false,
  });
  const changed = vi.fn();
  const detach = window.pond.onMachinePace(changed);
  detach();
  expect(changed).not.toHaveBeenCalled();
  await expect(window.pond.query("agent.mcpClients", {})).resolves.toEqual({
    clients: [],
  });
  expect(queries).not.toContain("agent.mcpClients");
  expect((await window.pond.appInfo()).version).toBe(`${version}-web`);
});

it("delivers deletion feedback on the visiting device without a host query or false connection error", async () => {
  const notifications: Array<string> = [];
  const errors: Array<string> = [];
  class VisitingNotification {
    static permission: NotificationPermission = "granted";
    constructor(title: string) {
      notifications.push(title);
    }
  }
  const prefs = {
    ...DEFAULT_PREFS,
    feedback: {
      ...DEFAULT_PREFS.feedback,
      notifications: {
        ...DEFAULT_PREFS.feedback.notifications,
        saveDeletion: true,
        folderDeletion: false,
      },
    },
  };
  const device = visitingDevice(async (path, init) => {
    if (path === "/web/capabilities")
      return Response.json({ host: { platform: "darwin" } });
    if (path === "/web/history")
      return Response.json({ revision: 0, canUndo: false, canRedo: false });
    if (
      path === "/web/query" &&
      JSON.parse(String(init?.body)).name === "settings.getPrefs"
    )
      return Response.json(prefs);
    throw new Error(`Unexpected host feedback request: ${path}`);
  }, VisitingNotification);
  const receive = (event: Event) => {
    if ("detail" in event) errors.push(String(event.detail));
  };
  window.addEventListener("iris-error", receive);
  try {
    await installBrowserAdapter("feedback-test", device);
    await expect(
      window.pond.query("feedback.emit", { event: "saveDeletion" }),
    ).resolves.toEqual({ ok: true });
    expect(notifications).toEqual(["Save Removed"]);
    await window.pond.query("feedback.emit", { event: "folderDeletion" });
    VisitingNotification.permission = "denied";
    await window.pond.query("feedback.emit", { event: "saveDeletion" });
    expect(notifications).toEqual(["Save Removed"]);
    expect(errors).toEqual([]);
  } finally {
    window.removeEventListener("iris-error", receive);
  }
});

it("shows why the host refused a Canvas edit instead of the generic retry copy", async () => {
  const refusal =
    "This Canvas changed in another window. Reload before saving your changes.";
  const device = visitingDevice(async (path, init) => {
    if (path === "/web/capabilities")
      return Response.json({ host: { platform: "darwin" } });
    if (path === "/web/history")
      return Response.json({ revision: 0, canUndo: false, canRedo: false });
    const { name } = JSON.parse(String(init?.body));
    return name === "canvases.update"
      ? Response.json({ error: refusal }, { status: 409 })
      : Response.json(DEFAULT_PREFS);
  });
  await installBrowserAdapter("canvas-refusal-test", device);
  await expect(
    window.pond.query("canvases.update", {
      id: "board",
      content: {
        viewport: { x: 0, y: 0, zoom: 1 },
        grid: true,
        items: [],
        connectors: [],
      },
      expectedContent: "a".repeat(64),
    }),
  ).rejects.toSatisfy(
    (error) =>
      errorCopy(error, "Your next change retries the save.") === refusal,
  );
});

it("delivers Are.na conversion progress through the browser subscription and removes listeners", async () => {
  const device = visitingDevice(async (path) => {
    if (path === "/web/capabilities")
      return Response.json({ host: { platform: "darwin" } });
    if (path === "/web/query") return Response.json(DEFAULT_PREFS);
    if (path === "/web/history")
      return Response.json({ revision: 0, canUndo: false, canRedo: false });
    throw new Error(`Unexpected host request: ${path}`);
  });
  await installBrowserAdapter("arena-progress-test", device);
  const received: Array<number> = [];
  const off = window.pond.onArenaLinkProgress((progress) =>
    received.push(progress.processed),
  );
  const events = BrowserEvents.latest;
  if (!events) throw new Error("Missing host event connection");
  const send = (processed: number) =>
    events.dispatchEvent(
      new MessageEvent("arena-link-progress", {
        data: JSON.stringify({
          id: "conversion",
          processed,
          total: 2,
          converted: processed,
          failed: 0,
        }),
      }),
    );
  send(1);
  off();
  send(2);
  expect(received).toEqual([1]);
});
