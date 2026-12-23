import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { WatchedFolder } from "@pond/schema/db";
import { afterEach, expect, it } from "vitest";
import { HostLocationListRequestSchema } from "../../shared/web-host-locations";
import { WebWatchedFolderRequestSchema } from "../../shared/web-watched-folder-contracts";
import type { WebWatchedFolderRequest } from "../../shared/web-watched-folder-contracts";
import { addWatchedFolder, moveWatchedFolder } from "../core/watched-folders";
import type {
  MoveWatchedFolderResult,
  WatchedFolderEdit,
} from "../core/watched-folders";
import { createHostLocations } from "./host-locations";
import { createWebWatchedFolder } from "./watched-folder";

const roots: Array<string> = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function fixture() {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "circe-web-watch-")),
  );
  roots.push(root);
  await mkdir(join(root, "Incoming"));
  const scope = { library: "library", session: "session" };
  const locations = createHostLocations({
    roots: async () => [{ name: "Mac host", path: root }],
  });
  const rootEntry = (
    await locations.list(
      HostLocationListRequestSchema.parse({ action: "list", purpose: "watch" }),
      scope,
    )
  ).entries[0];
  if (!rootEntry) throw new Error("Missing host root");
  const folder = (
    await locations.list(
      HostLocationListRequestSchema.parse({
        action: "list",
        purpose: "watch",
        handle: rootEntry.handle,
      }),
      scope,
    )
  ).entries[0];
  if (!folder) throw new Error("Missing watch folder");
  let folders: ReadonlyArray<WatchedFolder> = [];
  const changes: Array<string> = [];
  const apply = <Result>(edit: WatchedFolderEdit<Result>) => {
    changes.push(JSON.stringify(edit.result));
    folders = edit.folders;
    return edit.result;
  };
  const controller = createWebWatchedFolder({
    locations,
    libraryId: () => scope.library,
    read: async () => folders,
    watch: async (path, id) =>
      apply<MoveWatchedFolderResult>(
        id
          ? moveWatchedFolder(folders, id, path)
          : addWatchedFolder(folders, path, { makeId: () => "incoming" }),
      ),
    edit: async (change) => apply(change(folders)),
  });
  return {
    root,
    scope,
    locations,
    folder,
    changes,
    folders: () => folders,
    run: (request: WebWatchedFolderRequest) =>
      controller(request, scope.library, scope.session),
    controller,
  };
}

it("watches the selected host folder, then pauses, renames and stops it", async () => {
  const test = await fixture();
  const path = join(test.root, "Incoming");
  await expect(
    test.run({
      name: "autoImport.pickFolder",
      params: { folder: test.folder.handle },
    }),
  ).resolves.toEqual({ ok: true, id: "incoming", path });
  expect(test.folders()).toMatchObject([
    { id: "incoming", enabled: true, path },
  ]);
  await test.run({
    name: "autoImport.set",
    params: { id: "incoming", enabled: false, label: "Inbox" },
  });
  expect(test.folders()).toMatchObject([
    { enabled: false, label: "Inbox", mode: "copy", path },
  ]);
  await expect(
    test.run({ name: "autoImport.remove", params: { id: "incoming" } }),
  ).resolves.toEqual({ ok: true });
  expect(test.folders()).toEqual([]);
  await expect(
    test.run({ name: "autoImport.remove", params: { id: "incoming" } }),
  ).resolves.toEqual({ ok: false, reason: "missing" });
});

it("passes back why a folder can't be watched", async () => {
  const test = await fixture();
  const pick = {
    name: "autoImport.pickFolder" as const,
    params: { folder: test.folder.handle },
  };
  await test.run(pick);
  await expect(test.run(pick)).resolves.toEqual({
    ok: false,
    reason: "watched",
  });
  expect(test.folders()).toHaveLength(1);
});

it("rejects arbitrary paths, expired/foreign selections and stale Libraries before configuring", async () => {
  const test = await fixture();
  expect(
    WebWatchedFolderRequestSchema.safeParse({
      name: "autoImport.set",
      params: { id: "incoming", path: test.folder.path },
    }).success,
  ).toBe(false);
  for (const [library, session] of [
    ["other-library", "session"],
    ["library", "other-session"],
  ])
    await expect(
      test.controller(
        {
          name: "autoImport.pickFolder",
          params: { folder: test.folder.handle },
        },
        library ?? "",
        session ?? "",
      ),
    ).rejects.toThrow();
  await expect(
    test.controller(
      {
        name: "autoImport.pickFolder",
        params: { folder: crypto.randomUUID() },
      },
      "library",
      "session",
    ),
  ).rejects.toThrow("expired");
  const other = await test.locations.known(
    test.folder.path,
    "parent",
    test.scope,
  );
  await expect(
    test.controller(
      { name: "autoImport.pickFolder", params: { folder: other.handle } },
      "library",
      "session",
    ),
  ).rejects.toThrow("expired");
  expect(test.changes).toEqual([]);
});

it("reveal returns an inspect-only location instead of opening Finder on the Mac", async () => {
  const test = await fixture();
  const reveal = {
    name: "autoImport.reveal" as const,
    params: { id: "incoming" },
  };
  await expect(test.run(reveal)).resolves.toEqual({
    ok: false,
    reason: "missing",
  });
  await test.run({
    name: "autoImport.pickFolder",
    params: { folder: test.folder.handle },
  });
  const result = await test.run(reveal);
  expect(result).toMatchObject({
    ok: true,
    location: { path: test.folder.path },
  });
  if (!("location" in result) || !result.location)
    throw new Error("Missing inspect grant");
  await expect(
    test.locations.parent(result.location.handle, "watch", test.scope),
  ).rejects.toThrow("expired");
  expect(test.changes).toHaveLength(1);
});
