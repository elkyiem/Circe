import type Database from "better-sqlite3";
import { z } from "zod";
import {
  mediaEmbeddingVersion,
  textEmbeddingVersion,
} from "../../../shared/embeddings";
import { exploreScope, pathOrder } from "../../../shared/explore-layout";
import type {
  ExploreTheme,
  ExploreThemes,
} from "../../../shared/explore-layout";
import type { Db } from "../../db";
import { rankedLabels } from "../cluster-labels";
import type { LabelSource } from "../cluster-labels";
import { exploreLayoutVersion, MIN_LAYOUT } from "./layout-store";

/** The smallest region worth a label: fewer Saves than this are a stray corner, not a theme. */
const MIN_REGION = 6;
/** At most about this many regions, however large the map: smaller ones would crowd the view with names. */
const MAX_REGIONS = 48;
/** A run holding more than this share of the map is split near its middle, so one huge island still reads as parts. */
const MAX_SHARE = 1 / 16;
/** A step along the walk of at least this many cells crosses whitespace between neighbourhoods. */
const BREAK = 2;
/** A name has to be on at least this many of a region's Saves, and on this share of them. */
const MIN_SHARED = 2;
const MIN_NAMED_SHARE = 0.15;
/** A name has to be this much more common in its region than on the rest of the map, so "Design" doesn't name them all. */
const MIN_LIFT = 1.5;
/** Longer labels are sentences, usually one Save's title, not a theme. */
const MAX_LABEL = 40;
/** Names follow title and tag edits this long after them at most; a new map renames at once. */
const CACHE_MS = 60_000;

/**
 * Splits a map into regions of neighbouring Saves: runs along the Hilbert walk Explore lays its figures out by, cut
 * where the walk jumps across whitespace, so each region is one stretch of the figure on screen. Saves still waiting
 * for a vector (`placed` 0) shape the walk but join no region. Cuts at the widest jumps come first, and none leaves a
 * run shorter than the smallest region; a run left holding too much of the map is then halved at its widest step
 * near the middle. Each region lists card indices in walk order.
 */
export function themeRegions(
  cols: Int32Array,
  rows: Int32Array,
  placed: Uint8Array,
): Array<Int32Array> {
  const walk = pathOrder(cols, rows).filter((card) => placed[card] === 1);
  const count = walk.length;
  if (count < MIN_LAYOUT) return [];
  /** `steps[i]` is how far the walk moves to reach its i-th Save, in cells on either axis. */
  const steps = new Int32Array(count);
  for (let i = 1; i < count; i++) {
    const from = walk[i - 1] ?? 0;
    const to = walk[i] ?? 0;
    steps[i] = Math.max(
      Math.abs((cols[to] ?? 0) - (cols[from] ?? 0)),
      Math.abs((rows[to] ?? 0) - (rows[from] ?? 0)),
    );
  }
  const minSize = Math.max(MIN_REGION, Math.ceil(count / MAX_REGIONS));
  const maxSize = Math.max(minSize * 2, Math.ceil(count * MAX_SHARE));

  /** Cut positions, ascending: a cut at i starts a region with the walk's i-th Save. */
  const cuts: Array<number> = [];
  const candidates = Array.from({ length: count }, (_, i) => i)
    .filter((i) => i > 0 && (steps[i] ?? 0) >= BREAK)
    .sort((a, b) => (steps[b] ?? 0) - (steps[a] ?? 0) || a - b);
  for (const at of candidates) {
    let slot = 0;
    while (slot < cuts.length && (cuts[slot] ?? 0) < at) slot++;
    const before = slot > 0 ? (cuts[slot - 1] ?? 0) : 0;
    const after = slot < cuts.length ? (cuts[slot] ?? count) : count;
    if (at - before >= minSize && after - at >= minSize) {
      cuts.splice(slot, 0, at);
    }
  }

  const spans: Array<[number, number]> = [];
  const split = (start: number, end: number) => {
    if (end - start <= maxSize) {
      spans.push([start, end]);
      return;
    }
    const middle = (start + end) / 2;
    let best = start + minSize;
    for (let at = start + minSize; at <= end - minSize; at++) {
      const wider = (steps[at] ?? 0) - (steps[best] ?? 0);
      if (
        wider > 0 ||
        (wider === 0 && Math.abs(at - middle) < Math.abs(best - middle))
      ) {
        best = at;
      }
    }
    split(start, best);
    split(best, end);
  };
  let start = 0;
  for (const cut of [...cuts, count]) {
    split(start, cut);
    start = cut;
  }
  return spans.map(([from, to]) => walk.slice(from, to));
}

export interface ThemeSave extends LabelSource {
  id: string;
}

/** A tag written in lower case shows in Title Case on the map, as the app's labels do; anything else as it was typed. */
function displayLabel(label: string): string {
  if (label !== label.toLowerCase()) return label;
  return label
    .split(" ")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * Names each region from the titles and tags its Saves share, as Review Organization names its clusters, and drops the
 * ones with no fitting name: one too few of its Saves carry, one no more common there than on the rest of the map, a
 * sentence, or a name a larger region already took. Largest regions are named first and come first.
 */
export function nameRegions(
  regions: ReadonlyArray<ReadonlyArray<ThemeSave>>,
): Array<ExploreTheme> {
  const total = regions.reduce((sum, region) => sum + region.length, 0);
  const everywhere = new Map(
    rankedLabels(regions.flat()).map(({ label, count }) => [
      label.toLowerCase(),
      count,
    ]),
  );
  const used = new Set<string>();
  const themes: Array<ExploreTheme> = [];
  const order = regions
    .filter((region) => region.length >= MIN_REGION)
    .toSorted(
      (a, b) =>
        b.length - a.length || ((a[0]?.id ?? "") < (b[0]?.id ?? "") ? -1 : 1),
    );
  for (const region of order) {
    const size = region.length;
    const rest = total - size;
    const needed = Math.max(MIN_SHARED, Math.ceil(size * MIN_NAMED_SHARE));
    const name = rankedLabels(region).find(({ label, count }) => {
      const key = label.toLowerCase();
      if (count < needed || label.length > MAX_LABEL || used.has(key)) {
        return false;
      }
      if (rest === 0) return true;
      const outside = ((everywhere.get(key) ?? count) - count) / rest;
      return count / size >= MIN_LIFT * outside;
    });
    const anchor = region[Math.floor(size / 2)];
    if (!name || !anchor) continue;
    used.add(name.label.toLowerCase());
    themes.push({
      label: displayLabel(name.label),
      anchor: anchor.id,
      count: size,
    });
  }
  return themes;
}

const ThemeRowSchema = z.object({
  id: z.string(),
  col: z.number().int(),
  row: z.number().int(),
  placed: z.number().int(),
  title: z.string().nullable(),
  tags: z.string().nullable(),
});
const SignatureSchema = z.object({
  n: z.number(),
  placed: z.number(),
  sum: z.number(),
});
const TagsSchema = z.array(z.string()).catch([]);

function parseTags(raw: string | null): Array<string> {
  if (!raw) return [];
  try {
    return TagsSchema.parse(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** One answer per index, scope and map version, kept while the map's cells stay the same and for `CACHE_MS` at most. */
const cache = new Map<
  string,
  { signature: string; at: number; themes: ExploreThemes }
>();

/** The stored map's shape in one row: which Saves it holds and where, cheap enough to check on every ask. */
function signatureOf(
  sqlite: Database.Database,
  scope: string,
  version: string,
): string {
  const row = SignatureSchema.parse(
    sqlite
      .prepare(
        "SELECT count(*) AS n, count(reduced) AS placed, total(col * 65599 + row) AS sum FROM explore_positions WHERE scope = ? AND version = ?",
      )
      .get(scope, version),
  );
  return `${row.n}|${row.placed}|${row.sum}`;
}

/**
 * The named regions of one stored map: its live Saves split into runs of neighbours along the map's walk, each named
 * from the titles and tags its Saves share. A scope with no map for this version yet, or too few placed Saves, has none.
 */
export function exploreThemes(
  sqlite: Database.Database,
  scope: string,
  version: string,
  now = Date.now(),
): ExploreThemes {
  const key = `${sqlite.name}|${scope}|${version}`;
  const signature = signatureOf(sqlite, scope, version);
  const cached = cache.get(key);
  if (cached && cached.signature === signature && now - cached.at < CACHE_MS) {
    return cached.themes;
  }
  const rows = z.array(ThemeRowSchema).parse(
    sqlite
      .prepare(
        `SELECT p.save_id AS id, p.col AS col, p.row AS row, (p.reduced IS NOT NULL) AS placed,
                s.title AS title, s.tags AS tags
           FROM explore_positions p JOIN saves s ON s.id = p.save_id
          WHERE p.scope = ? AND p.version = ? AND s.deleted_at IS NULL`,
      )
      .all(scope, version),
  );
  const regions = themeRegions(
    Int32Array.from(rows, (row) => row.col),
    Int32Array.from(rows, (row) => row.row),
    Uint8Array.from(rows, (row) => row.placed),
  );
  const themes: ExploreThemes = {
    scope,
    version,
    themes: nameRegions(
      regions.map((region) =>
        Array.from(region, (card) => {
          const row = rows[card];
          return {
            id: row?.id ?? "",
            title: row?.title ?? null,
            tags: parseTags(row?.tags ?? null),
          };
        }),
      ),
    ),
  };
  cache.set(key, { signature, at: now, themes });
  return themes;
}

/** The named regions of the current map for the whole Library, or for one Folder and its subfolders. */
export function loadExploreThemes(
  db: Db,
  { folderId }: { folderId?: string } = {},
): ExploreThemes {
  const version = exploreLayoutVersion({
    text: textEmbeddingVersion(),
    clip: mediaEmbeddingVersion(),
  });
  return exploreThemes(db.$raw, exploreScope(folderId), version);
}
