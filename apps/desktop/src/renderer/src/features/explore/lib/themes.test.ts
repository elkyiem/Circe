import { describe, expect, it } from "vitest";
import {
  labelOpacity,
  onlyLabelsChanged,
  placeThemes,
  uncoveredLabels,
} from "./themes";

describe("placeThemes", () => {
  it("pins each theme to its anchor's card, largest first, and drops anchors off the map", () => {
    const index = new Map([
      ["a", 0],
      ["b", 1],
    ]);
    expect(
      placeThemes(
        [
          { label: "Posters", anchor: "a", count: 8 },
          { label: "Gone", anchor: "z", count: 40 },
          { label: "Type", anchor: "b", count: 20 },
        ],
        index,
      ),
    ).toEqual([
      { label: "Type", card: 1, count: 20 },
      { label: "Posters", card: 0, count: 8 },
    ]);
  });
});

describe("labelOpacity", () => {
  it("shows labels in full zoomed out and fades them away by card level", () => {
    expect(labelOpacity(10)).toBe(1);
    expect(labelOpacity(48)).toBe(1);
    expect(labelOpacity(84)).toBeCloseTo(0.5);
    expect(labelOpacity(120)).toBe(0);
    expect(labelOpacity(400)).toBe(0);
  });
});

function box(x: number, y: number) {
  return { x, y, width: 80, height: 20 };
}

describe("uncoveredLabels", () => {
  it("hides a label that would touch one shown before it", () => {
    expect([
      ...uncoveredLabels([box(100, 100), box(150, 105)], 400, 400),
    ]).toEqual([1, 0]);
    expect([
      ...uncoveredLabels([box(100, 100), box(100, 140)], 400, 400),
    ]).toEqual([1, 1]);
  });

  it("hides a label that runs off the view", () => {
    expect([
      ...uncoveredLabels([box(20, 100), box(200, 395)], 400, 400),
    ]).toEqual([0, 0]);
  });
});

describe("onlyLabelsChanged", () => {
  const base = { labels: true, figure: "circle", spacing: 1 };

  it("is true only when the labels switch alone flipped", () => {
    expect(onlyLabelsChanged(base, { ...base, labels: false })).toBe(true);
    expect(onlyLabelsChanged(base, { ...base })).toBe(false);
    expect(
      onlyLabelsChanged(base, { ...base, labels: false, spacing: 2 }),
    ).toBe(false);
  });
});
