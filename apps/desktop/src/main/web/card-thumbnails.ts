import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { saves, tasks } from "@pond/schema/db";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { app, BrowserWindow, powerMonitor } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import {
  CardLookSchema,
  cardPictureFile,
  cardPictureVersion,
  readCardLook,
} from "../../shared/card-pictures";
import type { CardLook } from "../../shared/card-pictures";
import { changesAssets } from "../core/duplicates/asset-index";
import { registerSyncActionListener } from "../core/executor";
import { mediaWarmPauseReason } from "../core/media-warm/policy";
import { mediaWarmSnapshot } from "../core/media-warm/service";
import { currentLibrary, libraryJob } from "../core/open-library";
import type { OpenLibrary } from "../core/open-library";
import { getPrefs } from "../core/prefs";
import { getOrCreateThumbnail } from "../core/thumbnail";
import { THUMBNAIL_MAX_IDLE_MS } from "../core/thumbnail-cache";
import { nextTurn } from "../lib/next-turn";
import { schedule } from "../lib/scheduler";
import { isPondPageUrl } from "../lib/trusted-url";
import { saveFile } from "../paths";

const PAGE_SIZE = 200;
const TICK_MS = 20_000;
const MEMORY_CHECK_MS = 5000;
const DAY_MS = 24 * 60 * 60 * 1000;

const StoredLooks = z.array(CardLookSchema.extend({ seenAt: z.number() }));

interface Picture {
  key: string;
  saveId: string;
  path: string;
  width: number;
  version: string | null;
}

async function readText(path: string): Promise<string | null> {
  return existsSync(path) ? readFile(path, "utf8") : null;
}

/**
 * Makes the grid thumbnails no card has asked for yet, one at a time. `folder` keeps the looks the pages
 * reported and, for each Library, every picture already handled. A handled picture is never made again, so a
 * failed one isn't retried and one the 60-day cleanup removed stays removed until a card asks for it.
 */
export function createCardThumbnails(deps: {
  folder: string;
  /** Whether nothing else needs the computer right now. */
  calm(library: OpenLibrary): Promise<boolean>;
}) {
  const looksPath = join(deps.folder, "looks.json");
  const lastReport = new Map<string, string>();
  let pictures: Array<Picture> = [];
  let handled = new Set<string>();
  let plannedFor: string | null = null;
  let running = false;
  let stopped = false;

  async function readLooks() {
    const text = await readText(looksPath);
    return text ? StoredLooks.parse(JSON.parse(text)) : [];
  }

  /** Lists what is missing, newest Save first, for the look seen last before older ones. */
  async function plan(library: OpenLibrary): Promise<void> {
    handled = new Set(
      (await readText(join(deps.folder, `${library.id}.txt`)))?.split("\n"),
    );
    const looks = (await readLooks()).filter(
      (look) => Date.now() - look.seenAt < THUMBNAIL_MAX_IDLE_MS,
    );
    const found = looks.map((): Array<Picture> => []);
    let after: { savedAt: number; id: string } | null = null;
    while (looks.length > 0 && !stopped && library.db.$raw.open) {
      const rows = library.db
        .select({
          id: saves.id,
          source: saves.source,
          files: saves.files,
          savedAt: saves.savedAt,
          profile: sql<number>`json_extract(${saves.rawSlim}, '$.capture.extras.profile') is not null`,
        })
        .from(saves)
        .where(
          and(
            isNull(saves.deletedAt),
            after
              ? sql`(${saves.savedAt}, ${saves.id}) < (${after.savedAt}, ${after.id})`
              : undefined,
          ),
        )
        .orderBy(desc(saves.savedAt), desc(saves.id))
        .limit(PAGE_SIZE)
        .all();
      for (const row of rows) {
        for (const [index, look] of looks.entries()) {
          const file = cardPictureFile(
            { ...row, profile: Boolean(row.profile) },
            look,
          );
          if (!file) continue;
          const version = cardPictureVersion(file);
          for (const width of look.widths) {
            const key = `${row.id}|${version ?? file.path}|${width}`;
            if (handled.has(key)) continue;
            found[index]?.push({
              key,
              saveId: row.id,
              path: file.path,
              width,
              version,
            });
          }
        }
      }
      const last = rows.at(-1);
      if (!last || rows.length < PAGE_SIZE) break;
      after = { savedAt: last.savedAt.getTime(), id: last.id };
      await nextTurn();
    }
    pictures = found.flat().reverse();
    if (!library.db.$raw.open) plannedFor = null;
  }

  async function prepare(library: OpenLibrary, picture: Picture) {
    if (handled.has(picture.key)) return;
    const sourcePath = saveFile(picture.saveId, picture.path);
    if (!existsSync(sourcePath)) return;
    await getOrCreateThumbnail({
      saveId: picture.saveId,
      sourcePath,
      width: picture.width,
      version: picture.version,
      priority: "background",
    });
    /** The Library's folder can go away mid-picture. That is not a picture that failed. */
    if (!existsSync(sourcePath)) return;
    handled.add(picture.key);
    await appendFile(
      join(deps.folder, `${library.id}.txt`),
      `${picture.key}\n`,
    );
  }

  return {
    /** Files changed in the Library, so the next run looks for new pictures. */
    changed(): void {
      plannedFor = null;
    },
    /** Keeps a look once a page reports it twice in a row, so passing through zoom steps leaves none. */
    async report(from: string, look: CardLook): Promise<void> {
      if (look.widths.length === 0) return;
      const key = JSON.stringify(look);
      const settled = lastReport.get(from) === key;
      lastReport.set(from, key);
      if (!settled) return;
      const looks = await readLooks();
      const same = ({ seenAt: _seenAt, ...known }: (typeof looks)[number]) =>
        JSON.stringify(CardLookSchema.parse(known)) === key;
      const known = looks.find(same);
      if (known && Date.now() - known.seenAt < DAY_MS) return;
      const next = [
        { ...look, seenAt: Date.now() },
        ...looks.filter((other) => !same(other)),
      ];
      await mkdir(deps.folder, { recursive: true });
      await writeFile(looksPath, JSON.stringify(next));
      if (!known) plannedFor = null;
    },
    /** Works through what is missing until something else needs the computer. The next run carries on. */
    async run(): Promise<void> {
      if (running || stopped) return;
      running = true;
      try {
        const library = await currentLibrary();
        if (!(await deps.calm(library))) return;
        if (plannedFor !== library.id) {
          plannedFor = library.id;
          await plan(library);
          if (pictures.length > 0) {
            log.info("[circe thumbnails] to prepare", pictures.length);
          }
        }
        while (
          pictures.length > 0 &&
          !stopped &&
          library.db.$raw.open &&
          (await deps.calm(library))
        ) {
          const picture = pictures.pop();
          if (picture) await prepare(library, picture);
        }
      } finally {
        running = false;
      }
    },
    stop(): void {
      stopped = true;
    },
  };
}

const run = promisify(execFile);

/** Pond reads the same kernel level in `machine-pace`, and only tells windows when it changes. */
async function memoryIsTight(): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const { stdout } = await run("/usr/sbin/sysctl", [
    "-n",
    "kern.memorystatus_vm_pressure_level",
  ]);
  return Number(stdout.trim()) > 1;
}

/** Prepares the grid's thumbnails for as long as Circé serves browsers. Removing this file's callers removes the feature. */
export function startCardThumbnails() {
  let browserUsedAt = 0;
  let memory = { tight: false, checkedAt: 0 };

  const cards = createCardThumbnails({
    folder: join(app.getPath("userData"), "card-thumbnails"),
    async calm(library) {
      const reason = mediaWarmPauseReason({
        idleSeconds: Math.min(
          powerMonitor.getSystemIdleTime(),
          (Date.now() - browserUsedAt) / 1000,
        ),
        onBattery: powerMonitor.isOnBatteryPower(),
        thermal:
          process.platform === "darwin"
            ? powerMonitor.getCurrentThermalState()
            : "unknown",
        manual: false,
      });
      if (reason || mediaWarmSnapshot().state === "indexing") return false;
      if (Date.now() - memory.checkedAt > MEMORY_CHECK_MS) {
        memory = { tight: await memoryIsTight(), checkedAt: Date.now() };
      }
      if (memory.tight) return false;
      return !library.db
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.status, "running"))
        .limit(1)
        .get();
    },
  });

  async function readMacWindows(): Promise<void> {
    for (const { webContents } of BrowserWindow.getAllWindows()) {
      if (webContents.isLoading() || !isPondPageUrl(webContents.getURL())) {
        continue;
      }
      const seen: unknown = await webContents.executeJavaScript(
        `(${readCardLook.toString()})(document)`,
      );
      const { tweetCover } = (await getPrefs()).preferences;
      await cards.report(
        `window-${webContents.id}`,
        CardLookSchema.parse({ ...Object(seen), tweetCover }),
      );
    }
  }

  const unregister = registerSyncActionListener((action) => {
    if (changesAssets(action)) cards.changed();
  });
  schedule({
    name: "card-thumbnails",
    every: TICK_MS,
    initialDelay: 60_000,
    fn: libraryJob(async () => {
      await readMacWindows();
      await cards.run();
    }),
  });
  app.once("before-quit", () => {
    unregister();
    cards.stop();
  });

  /** A browser sends its cards' look while someone is using it, so this also marks Circé as in use. */
  return async (look: CardLook): Promise<void> => {
    browserUsedAt = Date.now();
    await cards.report("browser", look);
  };
}
