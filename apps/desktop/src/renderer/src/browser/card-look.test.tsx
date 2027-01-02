import {
  cardPictureFile,
  cardPictureVersion,
  readCardLook,
} from "@shared/card-pictures";
import { afterEach, describe, expect, it } from "vitest";
import { pickCardUnit } from "@/features/saves/lib/media/units";
import { buildPondUrl } from "@/features/saves/lib/media/url";
import type { Save, SaveFile } from "@/features/saves/types";

const FILES: Array<SaveFile> = [
  ["tweet_screenshot_light", "tweet-light.png", "image/png"],
  ["tweet_screenshot_dark", "tweet-dark.png", "image/png"],
  ["thumbnail", "media-1.jpg_thumbnail.webp", "image/webp"],
  ["thumbnail", "thumbnail.webp", "image/webp"],
  ["thumbnail_dark", "thumbnail-dark.png", "image/png"],
  ["image", "media 1.jpg", "image/jpeg"],
  ["image", "media-2.heic", "image/heic"],
  ["video", "video-1.mp4", "video/mp4"],
  ["video", "video-2.mp4", "video/mp4"],
  ["poster", "poster-1.jpg", "image/jpeg"],
  ["document", "paper.pdf", "application/pdf"],
  ["file", "letter.docx", "application/octet-stream"],
].map(([kind = "", path = "", mimeType = ""], index) => ({
  kind,
  path,
  mimeType,
  sha256: index % 4 === 3 ? "" : `${index}bcdef1234567890`,
  size: 10,
}));

const card = (width: number, view = "grid") =>
  `<div data-card-thumb data-view="${view}"><img src="/web/media/a/b.jpg?v=1&tw=${width}&tv=3"></div>`;

function save(
  source: Save["source"],
  files: Array<SaveFile>,
  profile: boolean,
): Save {
  return {
    id: "01SAVE",
    source,
    sourceId: "1",
    url: "",
    title: null,
    description: null,
    author: null,
    notes: null,
    mediaUrl: null,
    mediaType: null,
    files,
    tags: [],
    savedAt: 0,
    createdAt: 0,
    deletedAt: null,
    rawJson: profile
      ? {
          extractorId: "test",
          extractedAt: "",
          capture: {
            id: "1",
            source,
            url: "",
            media: [],
            extras: { profile: {} },
          },
        }
      : null,
  };
}

describe("the picture the host prepares", () => {
  it("is the one the card asks for, for every mix of files", () => {
    const wrong: Array<string> = [];
    for (let mix = 0; mix < 2 ** FILES.length; mix += 1) {
      const files = FILES.filter((_, index) => mix & (1 << index));
      for (const source of ["twitter", "local", "instagram"] as const) {
        for (const profile of [false, true]) {
          for (const theme of ["light", "dark"] as const) {
            for (const tweetCover of ["media", "screenshot"] as const) {
              const card = save(source, files, profile);
              const unit = pickCardUnit(card, { theme, tweetCover });
              const shown = unit?.isVideo ? unit.posterUrl : unit?.url;
              const file = cardPictureFile(
                { source, files, profile },
                { theme, tweetCover },
              );
              const prepared = file ? buildPondUrl(card.id, file) : undefined;
              if (shown !== prepared)
                wrong.push(
                  `${source} ${theme} ${tweetCover} ${files.map((f) => f.path).join()}: ${shown} / ${prepared}`,
                );
            }
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("has the version in the card's address", () => {
    for (const file of FILES) {
      const address = new URL(buildPondUrl("01SAVE", file));
      expect(cardPictureVersion(file)).toBe(address.searchParams.get("v"));
    }
  });
});

describe("readCardLook", () => {
  afterEach(() => {
    document.body.replaceChildren();
    delete document.documentElement.dataset.theme;
  });

  it("keeps the grid's widths, not those of a few previews", () => {
    document.documentElement.dataset.theme = "light";
    document.body.innerHTML =
      card(384).repeat(30) + card(512, "justified").repeat(5) + card(256);
    const look = { theme: "light", widths: [384, 512] };
    expect(readCardLook(document)).toEqual(look);
    /** The Mac window runs the function from its source text. */
    const script = document.createElement("script");
    script.textContent = `document.title = JSON.stringify((${readCardLook.toString()})(document))`;
    document.head.append(script);
    expect(JSON.parse(document.title)).toEqual(look);
  });
});
