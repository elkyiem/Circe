/** What a group of Saves can be named from: each Save's title and tags. */
export interface LabelSource {
  title: string | null;
  tags: ReadonlyArray<string>;
}

export interface RankedLabel {
  label: string;
  /** Saves that carry this label, counted once per Save. */
  count: number;
}

/**
 * Every title and tag among `sources`, each counted once per Save and matched without regard to case, most frequent
 * first. A label shows as its first spelling in code-unit order, so "Design" wins over "design"; ties sort the same way.
 * Review Organization and Explore's theme labels both name groups from this.
 */
export function rankedLabels(
  sources: Iterable<LabelSource>,
): Array<RankedLabel> {
  const counts = new Map<string, RankedLabel>();
  for (const source of sources) {
    const labels = [source.title, ...source.tags].flatMap((raw) => {
      const label = raw?.replaceAll(/\s+/g, " ").trim();
      return label ? [label] : [];
    });
    const seen = new Set<string>();
    for (const label of labels) {
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const current = counts.get(key);
      if (!current) {
        counts.set(key, { count: 1, label });
        continue;
      }
      current.count += 1;
      if (label < current.label) current.label = label;
    }
  }
  return [...counts.values()].sort(
    (left, right) =>
      right.count - left.count ||
      (left.label < right.label ? -1 : left.label > right.label ? 1 : 0),
  );
}
