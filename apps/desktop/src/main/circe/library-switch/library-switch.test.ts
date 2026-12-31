import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  executeBatch,
  resumeMutations,
  suspendMutations,
} from "../../core/executor";
import {
  resumeLibraryTransfers,
  stopLibraryTransfers,
} from "../../core/library-transfers";
import { inShownLibrary } from "../../core/open-library";
import { readSave } from "../../core/pipeline/workers/apply";
import { setLibraryHost } from "../../database/lifecycle";
import { closeDb, openLibrary } from "../../db";
import { writeLibraryPointer } from "../../lib/library-pointer";
import { invalidatePaths, libraryId } from "../../paths";
import { createWebApp } from "../../web/app";
import { createWebFiles } from "../../web/files";
import { applyWebTransactions } from "../../web/mutations";
import { changeOpenLibrary } from "./change-library";
import { libraryAccess } from "./library-access";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const poster: Transaction = {
  kind: "create",
  model: "save",
  id: "poster",
  data: {
    id: "poster",
    source: "local",
    sourceId: "poster",
    url: "pond:local/poster",
    title: "Before",
    status: "complete",
  },
};

/** A request whose last bytes wait until the test lets them go. */
function heldBody(text: string) {
  const { promise: rest, resolve: finish } = Promise.withResolvers<void>();
  const bytes = new TextEncoder().encode(text);
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(bytes.slice(0, 5));
      await rest;
      controller.enqueue(bytes.slice(5));
      controller.close();
    },
  });
  return { body, finish };
}

/** What Pond does to the open Library when it opens the one at `root` in its place. */
async function openInstead(root: string): Promise<void> {
  await stopLibraryTransfers("interrupt");
  await suspendMutations();
  writeLibraryPointer(root);
  closeDb();
  invalidatePaths();
  resumeMutations();
  resumeLibraryTransfers();
  await openLibrary();
}

const title = () =>
  inShownLibrary(async () => (await readSave("poster"))?.title);

/** Resolves once a switch has closed the door to browsers. */
const changing = () =>
  vi.waitFor(() => expect(libraryAccess.isOpen()).toBe(false));

const importing = (token: string) =>
  JSON.stringify({
    name: "saves.importFiles",
    params: { paths: [token] },
  });

describe.skipIf(!nativeAvailable())(
  "a browser while the Mac switches Library",
  () => {
    let root = "";
    let origin = "";
    let cookie = "";
    let admitted: (() => void) | null = null;
    let close: (() => Promise<void>) | null = null;

    const folder = (name: string) => join(root, name + ".pond");

    const switchTo = (name: string) =>
      changeOpenLibrary(() => openInstead(folder(name)));

    const imported = (name: string) =>
      readdirSync(join(folder(name), "items")).filter(
        (item) => item !== "poster.info",
      );

    /** Resolves once the host has let the next request in. */
    const nextRequest = () =>
      new Promise<void>((resolve) => {
        admitted = resolve;
      });

    async function login() {
      const reply = await fetch(origin + "/web/session", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ key: "test-only-access-key" }),
      });
      cookie = (reply.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    }

    function send(
      path: string,
      library: string,
      body: BodyInit,
      method = "POST",
    ) {
      const init: RequestInit & { duplex: "half" } = {
        method,
        body,
        duplex: "half",
        headers: {
          origin,
          cookie,
          "x-iris-library": library,
          "x-iris-filename": "photo.txt",
          "content-type":
            method === "PUT" ? "application/octet-stream" : "application/json",
        },
      };
      return fetch(origin + path, init);
    }

    const rename = JSON.stringify({
      transactions: [
        {
          kind: "update",
          model: "save",
          id: "poster",
          before: { title: "Before" },
          patch: { title: "Edited in a browser" },
        },
      ],
    });

    beforeEach(async () => {
      root = mkdtempSync(join(tmpdir(), "circe-switch-"));
      vi.stubEnv("POND_SANDBOX", root);
      app.setPath("userData", join(root, "app-data"));
      app.setPath("home", root);
      mkdirSync(join(root, "app-data"), { recursive: true });
      setLibraryHost("app");
      for (const name of ["Second", "First"]) {
        mkdirSync(join(folder(name), "items"), { recursive: true });
        writeFileSync(
          join(folder(name), "metadata.json"),
          JSON.stringify({ id: name.toLowerCase(), name }),
        );
        await openInstead(folder(name));
        await inShownLibrary(() => executeBatch([poster]));
      }
      const files = createWebFiles(join(root, "web-files"));
      const config = {
        origin: "",
        key: "test-only-access-key",
        assets: "/nonexistent",
        inLibrary: <T>(run: () => Promise<T>) => {
          admitted?.();
          return inShownLibrary(run);
        },
        libraryId,
        query: async () => new Response(),
        media: async () => new Response(),
        subscribe: () => () => {},
        mutate: applyWebTransactions,
        upload: async (request: Request, filename: string, library: string) =>
          Response.json(await files.upload(request, filename, library)),
        files: files.query,
      };
      const server = serve({
        fetch: createWebApp(config).fetch,
        hostname: "127.0.0.1",
        port: 0,
      });
      await new Promise<void>((resolve) => {
        server.once("listening", resolve);
      });
      const { port } = z.object({ port: z.number() }).parse(server.address());
      origin = "http://127.0.0.1:" + port;
      config.origin = origin;
      close = () =>
        new Promise((resolve) => {
          if ("closeAllConnections" in server) server.closeAllConnections();
          server.close(() => resolve());
        });
      await login();
    });

    afterEach(async () => {
      await close?.();
      closeDb();
      setLibraryHost("agent");
      invalidatePaths();
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    });

    it("saves an edit already on its way in the Library it was made in, and refuses later ones", async () => {
      const { body, finish } = heldBody(rename);
      const editing = nextRequest();
      const edit = send("/web/transactions", "first", body);
      await editing;
      const switching = switchTo("Second");
      await changing();
      const during = await send("/web/transactions", "first", rename);
      finish();

      expect((await edit).status).toBe(200);
      await switching;
      expect(during.status).toBe(503);
      expect(libraryId()).toBe("second");
      expect(await title()).toBe("Before");

      /** A tab still on the first Library, whose browser has since signed in to the second. */
      await login();
      const stale = await send("/web/transactions", "first", rename);
      expect(stale.status).toBe(409);
      expect(await title()).toBe("Before");

      await switchTo("First");
      expect(await title()).toBe("Edited in a browser");
    });

    it("imports an upload only into the Library it was sent to", async () => {
      const { body, finish } = heldBody("a picture's bytes");
      const uploading = nextRequest();
      const upload = send("/web/upload", "first", body, "PUT");
      await uploading;
      const switching = switchTo("Second");
      await changing();
      finish();
      const { token } = z
        .object({ token: z.string() })
        .parse(await (await upload).json());
      await switching;

      await login();
      for (const library of ["first", "second"]) {
        const reply = await send("/web/files", library, importing(token));
        expect(reply.status).toBe(409);
      }
      expect(imported("Second")).toEqual([]);

      await switchTo("First");
      await login();
      const request = heldBody(importing(token));
      const startingImport = nextRequest();
      const reply = send("/web/files", "first", request.body);
      await startingImport;
      const leaving = switchTo("Second");
      await changing();
      request.finish();
      expect(await (await reply).json()).toMatchObject({ ok: true });
      await leaving;
      expect(libraryId()).toBe("second");
      expect(imported("First")).toHaveLength(1);
      expect(imported("Second")).toEqual([]);
    });
  },
);
