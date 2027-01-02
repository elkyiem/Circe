import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { inKeptLibrary } from "../core/open-library";
import type { OpenLibrary } from "../core/open-library";
import { wrapSqlite } from "../database/client";
import { migratePond } from "../database/migrations";
import { invalidatePaths, libraryPaths, saveDirIn } from "../paths";
import { servePondUrl } from "../protocol";
import { createCardThumbnails } from "./card-thumbnails";

/** Sharp's cache holds input files open, which blocks temp cleanup on Windows. */
sharp.cache(false);

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const ONE = "01J00000000000000000000001";
const TWO = "01J00000000000000000000002";
const LOOK = {
  theme: "dark",
  tweetCover: "media",
  widths: [256, 384],
} as const;

describe.skipIf(!nativeSqliteAvailable())("preparing card thumbnails", () => {
  let root: string;
  let library: OpenLibrary;
  let calm: () => boolean;

  /** A new worker stands for Circé started again: only what is on disk carries over. */
  const start = () =>
    createCardThumbnails({
      folder: join(root, "card-thumbnails"),
      calm: async () => calm(),
    });

  const inLibrary = <T>(run: () => Promise<T>) => inKeptLibrary(library, run);

  async function seen(cards: ReturnType<typeof start>) {
    const look = { ...LOOK, widths: [...LOOK.widths] };
    await cards.report("browser", look);
    await cards.report("browser", look);
  }

  async function addSave(id: string, bytes?: Buffer) {
    const picture =
      bytes ??
      (await sharp({
        create: { width: 900, height: 600, channels: 3, background: "#e17055" },
      })
        .jpeg()
        .toBuffer());
    const dir = saveDirIn(library.paths.libraryRoot, id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "media 1.jpg"), picture);
    library.db.$raw
      .prepare(
        "INSERT INTO saves (id, source, source_id, url, title, status, files) VALUES (?, 'local', ?, '', ?, 'complete', ?)",
      )
      .run(
        id,
        id,
        id,
        JSON.stringify([
          {
            path: "media 1.jpg",
            kind: "image",
            sha256: `${id.slice(-8)}0123456789`,
          },
        ]),
      );
  }

  const thumbnails = async () =>
    (await readdir(library.paths.thumbnailCache, { recursive: true }))
      .filter((name) => name.endsWith(".webp"))
      .sort();

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "circe-card-thumbnails-"));
    const sqlite = new Database(":memory:");
    migratePond(sqlite);
    library = {
      id: "test",
      paths: libraryPaths(
        join(root, "app"),
        join(root, "Library.pond"),
        "test",
      ),
      db: wrapSqlite(sqlite),
    };
    calm = () => true;
  });

  afterEach(async () => {
    library.db.$raw.close();
    invalidatePaths();
    await rm(root, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50,
    });
  });

  it("leaves the cards nothing to make", async () => {
    await addSave(ONE);
    await addSave(TWO);
    const cards = start();
    await seen(cards);
    await inLibrary(() => cards.run());

    const prepared = await thumbnails();
    expect(prepared).toHaveLength(4);
    for (const id of [ONE, TWO]) {
      for (const width of LOOK.widths) {
        const version = `${id.slice(-8)}0123`;
        const reply = await inLibrary(() =>
          servePondUrl(
            new Request(
              `pond://${id}/media%201.jpg?v=${version}&tw=${width}&tv=3`,
            ),
          ),
        );
        expect(reply.headers.get("content-type")).toBe("image/webp");
        await reply.arrayBuffer();
      }
    }
    expect(await thumbnails()).toEqual(prepared);
  });

  it("carries on after a restart and never remakes what was cleaned", async () => {
    await addSave(ONE);
    await addSave(TWO);
    let left = 2;
    calm = () => left-- > 0;
    const first = start();
    await seen(first);
    await inLibrary(() => first.run());
    expect(await thumbnails()).toHaveLength(1);

    await rm(library.paths.thumbnailCache, { recursive: true });
    await mkdir(library.paths.thumbnailCache);
    calm = () => true;
    await inLibrary(() => start().run());
    expect(await thumbnails()).toHaveLength(3);
  });

  it("tries a picture that can't be read once, until its file changes", async () => {
    await addSave(ONE, Buffer.from("not a picture"));
    const cards = start();
    await seen(cards);
    await inLibrary(() => cards.run());
    expect(await thumbnails()).toEqual([]);

    await writeFile(
      join(saveDirIn(library.paths.libraryRoot, ONE), "media 1.jpg"),
      await sharp({
        create: { width: 900, height: 600, channels: 3, background: "#00b894" },
      })
        .jpeg()
        .toBuffer(),
    );
    await inLibrary(() => start().run());
    expect(await thumbnails()).toEqual([]);

    library.db.$raw
      .prepare("UPDATE saves SET files = ?")
      .run(
        JSON.stringify([
          { path: "media 1.jpg", kind: "image", sha256: "replaced-0123456789" },
        ]),
      );
    await inLibrary(() => start().run());
    expect(await thumbnails()).toHaveLength(2);
  });

  it("stops when the Library closes", async () => {
    await addSave(ONE);
    await addSave(TWO);
    let checks = 0;
    calm = () => {
      checks += 1;
      if (checks === 3) library.db.$raw.close();
      return true;
    };
    const cards = start();
    await seen(cards);
    await inLibrary(() => cards.run());
    expect((await thumbnails()).length).toBeLessThan(4);
  });
});
