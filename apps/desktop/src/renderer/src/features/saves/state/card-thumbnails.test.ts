import { expect, it } from "vitest";
import { cardThumbnailFor, rememberCardThumbnail } from "./card-thumbnails";

it("finds a stored thumbnail from the original it was made from", () => {
  rememberCardThumbnail(
    "pond://save/media-1.jpg_thumbnail.webp?v=thumb",
    "pond://save/media-1.jpg_thumbnail.webp?v=thumb&tw=256",
  );

  expect(cardThumbnailFor("pond://save/media-1.jpg?v=original")).toBe(
    "pond://save/media-1.jpg_thumbnail.webp?v=thumb&tw=256",
  );
  expect(cardThumbnailFor("pond://save/media-2.jpg?v=original")).toBeNull();
  expect(cardThumbnailFor("pond://other/media-1.jpg?v=original")).toBeNull();
});
