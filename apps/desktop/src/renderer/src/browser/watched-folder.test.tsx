import { HostLocationEntrySchema } from "@shared/web-host-locations";
import { afterEach, expect, it } from "vitest";
import { finishHostLocation, hostLocationPickerStore } from "./host-locations";
import { createBrowserWatchedFolder } from "./watched-folder";

afterEach(() => finishHostLocation(null));

it("cancels choosing a watched folder without enabling or changing the native watcher", async () => {
  const requests: Array<[string, string | undefined]> = [];
  const client = createBrowserWatchedFolder(async (path, body) => {
    requests.push([path, body]);
    return { ok: true };
  });
  const selection = client.query("autoImport.pickFolder", {});
  expect(hostLocationPickerStore.state?.purpose).toBe("watch");
  finishHostLocation(null);
  await expect(selection).resolves.toEqual({ ok: false, reason: "cancelled" });
  expect(requests).toEqual([]);
});

it("sends the operation-scoped handle instead of the displayed Mac path", async () => {
  const entry = HostLocationEntrySchema.parse({
    handle: crypto.randomUUID(),
    path: "/Users/owner/Incoming",
    name: "Incoming",
    kind: "directory",
  });
  const requests: Array<[string, string | undefined]> = [];
  const client = createBrowserWatchedFolder(async (path, body) => {
    requests.push([path, body]);
    return { ok: true, id: "incoming", path: entry.path };
  });
  const selected = client.query("autoImport.pickFolder", { id: "incoming" });
  finishHostLocation({ entry });
  await expect(selected).resolves.toEqual({
    ok: true,
    id: "incoming",
    path: entry.path,
  });
  expect(requests).toEqual([
    [
      "watched-folder",
      JSON.stringify({
        name: "autoImport.pickFolder",
        params: { folder: entry.handle, id: "incoming" },
      }),
    ],
  ]);
  await expect(
    client.query("autoImport.set", {
      id: "incoming",
      path: entry.path,
      enabled: true,
    }),
  ).rejects.toThrow();
  expect(requests).toHaveLength(1);
});
