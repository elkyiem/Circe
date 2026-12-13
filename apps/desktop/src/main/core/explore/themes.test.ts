import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { pathOrder } from "../../../shared/explore-layout";
import { exploreThemes, nameRegions, themeRegions } from "./themes";
import type { ThemeSave } from "./themes";

/** Cells of a `width` by `height` block whose top-left cell is `col`, `row`. */
function block(
  col: number,
  row: number,
  width: number,
  height: number,
): Array<[number, number]> {
  return Array.from({ length: width * height }, (_, i) => [
    col + (i % width),
    row + Math.floor(i / width),
  ]);
}

function grid(
  cells: ReadonlyArray<[number, number]>,
  waiting: ReadonlyArray<[number, number]> = [],
) {
  const all = [...cells, ...waiting];
  return {
    cols: Int32Array.from(all, ([col]) => col),
    rows: Int32Array.from(all, ([, row]) => row),
    placed: Uint8Array.from(all, (_, i) => (i < cells.length ? 1 : 0)),
  };
}

describe("themeRegions", () => {
  it("cuts the walk where it crosses whitespace, one region per island", () => {
    /** Each island fills one aligned 4 by 4 square, which a Hilbert walk visits in one go. */
    const islands = [block(0, 0, 4, 3), block(8, 0, 4, 3), block(16, 0, 4, 3)];
    const { cols, rows, placed } = grid(islands.flat(), [
      [30, 30],
      [31, 30],
    ]);
    const regions = themeRegions(cols, rows, placed);
    expect(regions.map((region) => region.length)).toEqual([12, 12, 12]);
    for (const region of regions) {
      expect(
        new Set(Array.from(region, (card) => Math.floor(card / 12))).size,
      ).toBe(1);
    }
    /** Saves waiting for a vector join no region. */
    expect(regions.reduce((sum, region) => sum + region.length, 0)).toBe(36);
    expect(regions.some((region) => region.includes(36))).toBe(false);
  });

  it("keeps each region one stretch of the walk", () => {
    const { cols, rows, placed } = grid([
      ...block(0, 0, 4, 3),
      ...block(8, 0, 4, 3),
      ...block(16, 0, 4, 3),
    ]);
    const walk = Array.from(pathOrder(cols, rows));
    expect(themeRegions(cols, rows, placed).flatMap((r) => [...r])).toEqual(
      walk,
    );
  });

  it("never cuts off fewer Saves than the smallest region", () => {
    /** Three stray Saves sit apart from the rest: too few to stand alone, so they ride with a neighbour. */
    const { cols, rows, placed } = grid([
      ...block(0, 0, 4, 3),
      ...block(8, 0, 4, 3),
      [20, 0],
      [21, 0],
      [20, 1],
    ]);
    const regions = themeRegions(cols, rows, placed);
    for (const region of regions) {
      expect(region.length).toBeGreaterThanOrEqual(6);
    }
    const strays = regions.find((region) => region.includes(24));
    expect(strays?.length).toBeGreaterThan(3);
    expect(strays?.includes(25) && strays.includes(26)).toBe(true);
  });

  it("halves a region holding too much of the map", () => {
    const { cols, rows, placed } = grid(block(0, 0, 8, 8));
    const regions = themeRegions(cols, rows, placed);
    expect(regions.length).toBeGreaterThan(1);
    for (const region of regions) {
      expect(region.length).toBeGreaterThanOrEqual(6);
      expect(region.length).toBeLessThanOrEqual(12);
    }
    expect(regions.reduce((sum, region) => sum + region.length, 0)).toBe(64);
  });

  it("finds nothing on a map too small to have themes", () => {
    const { cols, rows, placed } = grid(block(0, 0, 4, 4));
    expect(themeRegions(cols, rows, placed)).toEqual([]);
    const ringOnly = grid([], block(0, 0, 8, 8));
    expect(themeRegions(ringOnly.cols, ringOnly.rows, ringOnly.placed)).toEqual(
      [],
    );
  });
});

function saves(
  prefix: string,
  count: number,
  tags: (i: number) => Array<string>,
  title: (i: number) => string | null = (i) => `${prefix} ${i}`,
): Array<ThemeSave> {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${String(i).padStart(2, "0")}`,
    title: title(i),
    tags: tags(i),
  }));
}

describe("nameRegions", () => {
  it("names each region from its most shared tag, largest first, anchored mid-run", () => {
    const themes = nameRegions([
      saves("a", 8, () => ["typography"]),
      saves("b", 12, (i) => (i < 9 ? ["Brutalist portfolios"] : ["misc"])),
    ]);
    expect(themes).toEqual([
      { label: "Brutalist portfolios", anchor: "b-06", count: 12 },
      { label: "Typography", anchor: "a-04", count: 8 },
    ]);
  });

  it("title-cases a lower-case tag and keeps a typed one", () => {
    const [theme] = nameRegions([
      saves("a", 6, () => ["brutalist portfolios"]),
      saves("b", 6, () => ["iOS"]),
    ]);
    expect(theme?.label).toBe("Brutalist Portfolios");
    expect(nameRegions([saves("b", 6, () => ["iOS"])])[0]?.label).toBe("iOS");
  });

  it("skips a name found all over the map", () => {
    const themes = nameRegions([
      saves("a", 10, () => ["design", "typography"]),
      saves("b", 10, () => ["design"]),
    ]);
    expect(themes.map((theme) => theme.label)).toEqual(["Typography"]);
  });

  it("skips a region whose Saves share no name", () => {
    expect(
      nameRegions([
        saves("a", 10, (i) => [`tag ${i}`]),
        saves("b", 10, () => ["colour"]),
      ]).map((theme) => theme.label),
    ).toEqual(["Colour"]);
  });

  it("needs a name on enough of the region's Saves", () => {
    /** Two of 20 is below the 15% a name needs. */
    expect(
      nameRegions([saves("a", 20, (i) => (i < 2 ? ["rare"] : []))]),
    ).toEqual([]);
  });

  it("gives a name to one region only, and skips sentences and tiny regions", () => {
    const long = "A very long title that reads like a sentence of prose";
    const themes = nameRegions([
      saves("a", 12, () => ["posters"]),
      saves("b", 8, (i) => (i < 6 ? ["posters", "layout"] : ["posters"])),
      saves(
        "c",
        8,
        () => [],
        () => long,
      ),
      saves("d", 4, () => ["tiny"]),
    ]);
    expect(themes.map((theme) => theme.label)).toEqual(["Posters", "Layout"]);
  });
});

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** A stored map of three islands of twelve Saves, each tagged with its own theme. */
function seeded() {
  const sqlite = new Database(":memory:");
  sqlite.exec(`
    CREATE TABLE saves (id TEXT PRIMARY KEY, title TEXT, tags TEXT, deleted_at INTEGER);
    CREATE TABLE explore_positions (scope TEXT, version TEXT, save_id TEXT, col INTEGER, row INTEGER, reduced BLOB);
  `);
  const insertSave = sqlite.prepare(
    "INSERT INTO saves (id, title, tags, deleted_at) VALUES (?, ?, ?, ?)",
  );
  const insertCell = sqlite.prepare(
    "INSERT INTO explore_positions VALUES ('library', 'v1', ?, ?, ?, ?)",
  );
  const reduced = Buffer.from(new Float32Array([1, 0]).buffer);
  const islands = [
    { col: 0, tag: "typography" },
    { col: 8, tag: "architecture" },
    { col: 16, tag: "recipes" },
  ];
  for (const [island, { col, tag }] of islands.entries()) {
    for (const [i, [c, r]] of block(col, 0, 4, 3).entries()) {
      const id = `s${island}-${i}`;
      insertSave.run(id, `Save ${id}`, JSON.stringify([tag]), null);
      insertCell.run(id, c, r, reduced);
    }
  }
  return sqlite;
}

describe.skipIf(!nativeAvailable())("exploreThemes", () => {
  it("names the regions of a stored map and keeps the answer while the map holds", () => {
    const sqlite = seeded();
    const first = exploreThemes(sqlite, "library", "v1", 1000);
    expect(first.themes.map((theme) => theme.label).sort()).toEqual([
      "Architecture",
      "Recipes",
      "Typography",
    ]);
    expect(first.themes.every((theme) => theme.count === 12)).toBe(true);
    sqlite.prepare("UPDATE saves SET tags = '[\"other\"]'").run();
    expect(exploreThemes(sqlite, "library", "v1", 2000)).toBe(first);
    /** A changed map, or an old enough answer, is read again. */
    expect(exploreThemes(sqlite, "library", "v1", 120_000).themes).toEqual([]);
    expect(exploreThemes(sqlite, "library", "v2", 120_000).themes).toEqual([]);
    sqlite.close();
  });

  it("leaves Saves in the Trash out", () => {
    const sqlite = seeded();
    sqlite
      .prepare("UPDATE saves SET deleted_at = 1 WHERE id LIKE 's2-%'")
      .run();
    expect(
      exploreThemes(sqlite, "library", "v1").themes.map((theme) => theme.label),
    ).not.toContain("Recipes");
    sqlite.close();
  });
});
