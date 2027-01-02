import { readCardLook } from "@shared/card-pictures";
import type { CardLook } from "@shared/card-pictures";
import log from "electron-log/renderer";
import { getPrefsSnapshot } from "@/shared/state/prefs";

const REPORT_EVERY_MS = 5000;

/** While someone uses this page, tells the host so, and which pictures the cards on it ask for. */
export function reportCardLook(libraryId: string): void {
  let reportedAt = 0;
  const report = () => {
    if (Date.now() - reportedAt < REPORT_EVERY_MS) return;
    reportedAt = Date.now();
    const look: CardLook = {
      ...readCardLook(document),
      tweetCover: getPrefsSnapshot()?.preferences.tweetCover ?? "media",
    };
    void fetch("/web/card-look", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-iris-library": libraryId,
      },
      body: JSON.stringify(look),
    }).catch((cause: unknown) => log.debug("[circe] card look", cause));
  };
  for (const type of ["pointermove", "pointerdown", "wheel", "keydown"]) {
    window.addEventListener(type, report, { capture: true, passive: true });
  }
}
