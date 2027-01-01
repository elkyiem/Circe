/** Maps a media URL to the card thumbnail decoded from that same file, so the viewer never paints a cover that shows other media. */
const LIMIT = 512;
const thumbnails = new Map<string, string>();

/** A card shows `photo.jpg_thumbnail.webp` while the viewer asks for `photo.jpg`, each with its own version. */
function withoutVersion(url: string): string {
  return url.replace(/\?.*$/, "");
}

export function rememberCardThumbnail(url: string, shown: string): void {
  const file = withoutVersion(url);
  const source = file.replace(/_thumbnail\.(?:webp|png)$/, "");
  const original = source === file ? url : source;
  thumbnails.delete(original);
  thumbnails.set(original, shown);
  if (thumbnails.size <= LIMIT) return;
  const oldest = thumbnails.keys().next();
  if (!oldest.done) thumbnails.delete(oldest.value);
}

export function cardThumbnailFor(original: string): string | null {
  return (
    thumbnails.get(original) ?? thumbnails.get(withoutVersion(original)) ?? null
  );
}
