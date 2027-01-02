import type { Save, SaveFile } from "@pond/schema/db";
import { z } from "zod";
import { classifyLibraryFile } from "./file-format";
import { isVideoFile } from "./media-index";
import {
  isAuxiliaryKind,
  isOriginalImageKind,
  isPostRenderKind,
  isTextCardThumbnailPath,
  POST_RENDER_DARK_KIND,
  POST_RENDER_LIGHT_KIND,
  POSTER_KIND,
  rendersPostCard,
  THUMBNAIL_DARK_KIND,
  THUMBNAIL_KIND,
} from "./save-file-names";

/** What decides which pictures a page's cards ask for. */
export const CardLookSchema = z.strictObject({
  theme: z.enum(["light", "dark"]),
  tweetCover: z.enum(["media", "screenshot"]),
  widths: z.array(z.number().int().min(16).max(2048)).max(8),
});
export type CardLook = z.infer<typeof CardLookSchema>;

interface CardPage {
  documentElement: { dataset: Record<string, string | undefined> };
  querySelectorAll(
    selector: string,
  ): Iterable<{ getAttribute(name: string): string | null }>;
}

/**
 * Reads the theme and picture widths of the cards on a page. Widths under a tenth of the cards come from
 * previews and panels, not the grid. The host also runs this inside the Mac window from its source text,
 * so it can use nothing from outside its own body.
 */
export function readCardLook(
  page: CardPage,
): Pick<CardLook, "theme" | "widths"> {
  const counts = new Map<number, number>();
  let total = 0;
  for (const image of page.querySelectorAll(
    "[data-card-thumb][data-view] img",
  )) {
    const width = /[?&](?:tw|preview)=(\d+)&tv=/.exec(
      image.getAttribute("src") ?? "",
    )?.[1];
    if (!width) continue;
    total += 1;
    counts.set(Number(width), (counts.get(Number(width)) ?? 0) + 1);
  }
  return {
    theme: page.documentElement.dataset.theme === "light" ? "light" : "dark",
    widths: [...counts]
      .flatMap(([width, count]) => (count * 10 >= total ? [width] : []))
      .sort((a, b) => a - b),
  };
}

function first(
  files: ReadonlyArray<SaveFile>,
  kinds: ReadonlyArray<string>,
): SaveFile | undefined {
  for (const kind of kinds) {
    const file = files.find((candidate) => candidate.kind === kind);
    if (file) return file;
  }
  return undefined;
}

function previewKind(file: SaveFile) {
  return classifyLibraryFile(file.path, file.mimeType).previewKind;
}

/** The file whose thumbnail a card shows, as the renderer's `pickCardUnit` chooses it. Null when the card draws something live. */
export function cardPictureFile(
  save: Pick<Save, "source" | "files"> & { profile: boolean },
  look: Pick<CardLook, "theme" | "tweetCover">,
): SaveFile | null {
  const files = save.files ?? [];
  const dark = look.theme === "dark";
  const screenshot =
    rendersPostCard(save.source) && !save.profile
      ? first(
          files,
          dark
            ? [POST_RENDER_DARK_KIND, POST_RENDER_LIGHT_KIND]
            : [POST_RENDER_LIGHT_KIND, POST_RENDER_DARK_KIND],
        )
      : undefined;
  if (look.tweetCover === "screenshot" && screenshot) return screenshot;

  const originals = files.filter(
    (file) =>
      !isAuxiliaryKind(file.kind) &&
      file.kind !== "archive" &&
      file.kind !== "archive_manifest",
  );
  const cover = first(
    files.filter(
      (file) =>
        save.profile ||
        originals.length === 0 ||
        !isTextCardThumbnailPath(file.path),
    ),
    dark
      ? [THUMBNAIL_DARK_KIND, THUMBNAIL_KIND]
      : [THUMBNAIL_KIND, THUMBNAIL_DARK_KIND],
  );
  if (cover) return cover;

  const media = originals.filter((file) => !isPostRenderKind(file.kind));
  const poster = first(files, [POSTER_KIND]);
  const videos = media.filter(
    (file) => isVideoFile(file) && previewKind(file) === "video",
  );
  const images = media.filter(
    (file) =>
      isOriginalImageKind(file.kind) ||
      ["direct-image", "native-image"].includes(previewKind(file)),
  );
  if (videos.length > 0) {
    const coverImage =
      videos.length === 1 && images.length === 1 && save.source !== "local"
        ? images[0]
        : undefined;
    return poster ?? coverImage ?? null;
  }
  const document = media.find((file) =>
    ["audio", "pdf", "font", "generic"].includes(previewKind(file)),
  );
  return (
    images[0] ??
    screenshot ??
    poster ??
    /** Cards draw fonts live. */
    (document && previewKind(document) !== "font" ? document : null)
  );
}

/** The version a card puts in its picture's address, as the renderer's `buildPondUrl` writes it. */
export function cardPictureVersion(file: SaveFile): string | null {
  return file.sha256 && file.sha256.length >= 8
    ? file.sha256.slice(0, 12)
    : null;
}
