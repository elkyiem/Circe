import { useEffect, useRef } from "react";
import { CARD } from "@/features/explore/lib/cards";
import type { ExploreScene } from "@/features/explore/lib/scene";
import { labelOpacity, uncoveredLabels } from "@/features/explore/lib/themes";
import type { LabelBox, PlacedTheme } from "@/features/explore/lib/themes";
import styles from "./styles.module.css";

/**
 * The names of the map's themes when it's arranged by meaning, each over the card in the middle of its region. They
 * follow the camera every frame, written straight to their style so panning never re-renders React, show in full zoomed
 * out and fade as the cards grow to a size you can read. Where two would touch, the larger theme's name shows. Each
 * sits where its card's cell is, with no lens: in 3D that's the map's own plane, which the cards stand out of on both
 * sides, so the name stays over its region however deep the map is and never jumps under the pointer.
 */
export function ThemeLabels({
  themes,
  scene,
}: {
  /** Largest first, which is also the order names win a spot on screen. */
  themes: ReadonlyArray<PlacedTheme>;
  /** The live scene; read every frame, since a refresh can replace it. */
  scene: () => Pick<ExploreScene, "camera" | "cardRect"> | null;
}) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    /** Measured once: a label's size doesn't change while the map moves. */
    const sizes = new Map<HTMLElement, { width: number; height: number }>();
    const place = () => {
      const shown = scene();
      const root = rootRef.current;
      if (shown && root) {
        const elements = [
          ...root.querySelectorAll<HTMLElement>("[data-explore-theme-label]"),
        ];
        const opacity = labelOpacity(CARD * shown.camera.zoom);
        root.style.opacity = String(opacity);
        const boxes: Array<LabelBox> = elements.map((element, i) => {
          let size = sizes.get(element);
          if (!size) {
            size = { width: element.offsetWidth, height: element.offsetHeight };
            sizes.set(element, size);
          }
          const rect = shown.cardRect(themes[i]?.card ?? 0);
          return {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
            ...size,
          };
        });
        const uncovered =
          opacity > 0
            ? uncoveredLabels(boxes, root.clientWidth, root.clientHeight)
            : new Uint8Array(boxes.length);
        for (const [i, element] of elements.entries()) {
          const box = boxes[i];
          if (!box) continue;
          element.style.transform = `translate(${box.x - box.width / 2}px, ${box.y - box.height / 2}px)`;
          if (opacity > 0) element.dataset.shown = "";
          else delete element.dataset.shown;
          if (uncovered[i]) element.dataset.uncovered = "";
          else delete element.dataset.uncovered;
        }
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [themes, scene]);

  return (
    <div
      ref={rootRef}
      className={styles.labels}
      aria-hidden
      data-explore-theme-labels=""
    >
      {themes.map((theme) => (
        <div
          key={`${theme.card}:${theme.label}`}
          className={styles.label}
          data-explore-theme-label={theme.label}
          data-explore-theme-count={theme.count}
        >
          <span className={styles.pill}>{theme.label}</span>
        </div>
      ))}
    </div>
  );
}
