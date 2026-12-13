import type { ExploreTheme } from "@shared/explore-layout";

/** A theme label pinned to the card it sits on. */
export interface PlacedTheme {
  label: string;
  card: number;
  count: number;
}

/** CSS px a card is long on screen while labels show in full, and once they've faded away: a card you can make out. */
const FULL_BELOW = 48;
const GONE_FROM = 120;
/** CSS px kept clear between two labels, and between a label and the view's edge. */
const CLEARANCE = 4;

/** The themes whose anchor is on the map, largest first. */
export function placeThemes(
  themes: ReadonlyArray<ExploreTheme>,
  index: ReadonlyMap<string, number>,
): Array<PlacedTheme> {
  return themes
    .flatMap(({ label, anchor, count }) => {
      const card = index.get(anchor);
      return card === undefined ? [] : [{ label, card, count }];
    })
    .toSorted((a, b) => b.count - a.count || a.card - b.card);
}

/** How strongly labels show when cards are `cardPx` long on screen: in full zoomed out, gone at card level. */
export function labelOpacity(cardPx: number): number {
  if (cardPx <= FULL_BELOW) return 1;
  if (cardPx >= GONE_FROM) return 0;
  return (GONE_FROM - cardPx) / (GONE_FROM - FULL_BELOW);
}

/** A label's box on screen, centred on `x`, `y`, in CSS px. */
export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Which labels to show, given in priority order: each one that fits in the view without touching a label shown before
 * it. 1 shows, 0 hides.
 */
export function uncoveredLabels(
  boxes: ReadonlyArray<LabelBox>,
  width: number,
  height: number,
): Uint8Array {
  const shown = new Uint8Array(boxes.length);
  const kept: Array<LabelBox> = [];
  for (const [i, box] of boxes.entries()) {
    const halfW = box.width / 2 + CLEARANCE;
    const halfH = box.height / 2 + CLEARANCE;
    if (
      box.x - halfW < 0 ||
      box.y - halfH < 0 ||
      box.x + halfW > width ||
      box.y + halfH > height
    ) {
      continue;
    }
    const overlaps = kept.some(
      (other) =>
        Math.abs(other.x - box.x) < (other.width + box.width) / 2 + CLEARANCE &&
        Math.abs(other.y - box.y) < (other.height + box.height) / 2 + CLEARANCE,
    );
    if (overlaps) continue;
    kept.push(box);
    shown[i] = 1;
  }
  return shown;
}

/** True when two organizations differ in nothing but whether theme labels show, so no card needs to move. */
export function onlyLabelsChanged<T extends { labels: boolean }>(
  before: T,
  next: T,
): boolean {
  if (before.labels === next.labels) return false;
  const was = new Map<string, unknown>(Object.entries(before));
  return Object.entries(next).every(
    ([key, value]: [string, unknown]) =>
      key === "labels" || was.get(key) === value,
  );
}
