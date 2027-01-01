import { isHTMLElement } from "@pond/ui/dom";
import { libraryChrome } from "@/features/library/state/library-chrome";
import { currentRouteMeta } from "@/shared/lib/route-meta";

/** Short enough that a slow PC finishes the slide within 250 ms of the click. */
const SLIDE_MS = 130;
const EASING = "cubic-bezier(0.165, 0.84, 0.44, 1)";

const SIDES = {
  left: { attribute: "data-left-open", panes: ["left", "center"], toward: 1 },
  right: { attribute: "data-right-open", panes: ["right"], toward: -1 },
} as const;

type Side = keyof typeof SIDES;

interface Slide {
  /** Where the panes rest until the grid has re-packed and the columns take their new widths. */
  offset: number;
  width: number;
  startedAt: number;
  animations: Array<Animation>;
}

function wantsOpen(side: Side): boolean {
  const { sidebarOpen, detailsOpen } = libraryChrome.getState();
  const route = currentRouteMeta();
  return side === "left"
    ? sidebarOpen && !route?.sidebarHidden && !route?.railOnly
    : detailsOpen && route?.details !== null;
}

function pane(root: HTMLElement, slot: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(
    `:scope > [data-slot="panes"] > [data-slot="${slot}"]`,
  );
}

function slideDuration(): number {
  const reduced =
    document.documentElement.dataset.reduceMotion === "true" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  return reduced ? 0 : SLIDE_MS;
}

/**
 * Pond opens a column only once every mounted card has re-rendered at the new width, which takes hundreds of
 * milliseconds on a slow PC. This slides the panes with a transform as soon as a column is toggled, then hands over to
 * the real widths when they land. Pond marks the window on each toggle, whether it came from a button, a shortcut or a menu.
 */
export function slideDrawersAtClick(): () => void {
  const slides = new Map<Side, Slide>();

  const play = (
    root: HTMLElement,
    side: Side,
    { from, duration }: { from: number | null; duration: number },
  ) => {
    const slide = slides.get(side);
    if (!slide) return;
    const previous = slide.animations;
    slide.animations = SIDES[side].panes.flatMap((slot) => {
      const element = pane(root, slot);
      if (!element) return [];
      const start =
        from ?? new DOMMatrix(getComputedStyle(element).transform).m41;
      return [
        element.animate(
          [
            { transform: `translateX(${start}px)` },
            { transform: `translateX(${slide.offset}px)` },
          ],
          {
            duration,
            easing: EASING,
            fill: slide.offset === 0 ? "none" : "forwards",
          },
        ),
      ];
    });
    for (const animation of previous) animation.cancel();
  };

  const settle = (root: HTMLElement) => {
    if (
      root.dataset.drawerSlide === undefined ||
      [...slides.values()].some((slide) => slide.offset !== 0)
    )
      return;
    /** Applies the new widths while the column transition is still off. */
    pane(root, "center")?.getBoundingClientRect();
    delete root.dataset.drawerSlide;
  };

  const reset = (root: HTMLElement) => {
    for (const slide of slides.values())
      for (const animation of slide.animations) animation.cancel();
    slides.clear();
    delete root.dataset.drawerSlide;
  };

  const toggled = (root: HTMLElement, side: Side) => {
    const { attribute, toward } = SIDES[side];
    const open = wantsOpen(side);
    const column = pane(root, side)?.firstElementChild;
    if (!isHTMLElement(column)) return;
    const width = column.offsetWidth;
    const offset =
      open === root.hasAttribute(attribute)
        ? 0
        : (open ? width : -width) * toward;
    const current = slides.get(side);
    if (offset === (current?.offset ?? 0)) return;
    slides.set(side, {
      offset,
      width,
      startedAt: performance.now(),
      animations: current?.animations ?? [],
    });
    root.dataset.drawerSlide = "";
    play(root, side, { from: null, duration: slideDuration() });
  };

  const committed = (root: HTMLElement, side: Side) => {
    const slide = slides.get(side);
    if (!slide || slide.offset === 0) return;
    const { attribute, panes, toward } = SIDES[side];
    const shift =
      (root.hasAttribute(attribute) ? slide.width : -slide.width) * toward;
    const element = pane(root, panes[0]);
    const at = element
      ? new DOMMatrix(getComputedStyle(element).transform).m41
      : slide.offset;
    slide.offset -= shift;
    play(root, side, {
      from: at - shift,
      duration: Math.max(
        0,
        slideDuration() - (performance.now() - slide.startedAt),
      ),
    });
    settle(root);
  };

  const observer = new MutationObserver((records) => {
    if (matchMedia("(max-width: 700px)").matches) return;
    for (const { target, attributeName, oldValue } of records) {
      if (
        !isHTMLElement(target) ||
        target.dataset.slot !== "window" ||
        !attributeName
      )
        continue;
      if (target.hasAttribute("data-instant")) {
        reset(target);
      } else if (attributeName === "data-layout-transition") {
        if (!target.hasAttribute(attributeName)) continue;
        toggled(target, "left");
        toggled(target, "right");
        settle(target);
      } else if ((oldValue !== null) !== target.hasAttribute(attributeName)) {
        if (attributeName === SIDES.left.attribute) committed(target, "left");
        if (attributeName === SIDES.right.attribute) committed(target, "right");
      }
    }
  });
  observer.observe(document, {
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: [
      "data-layout-transition",
      "data-instant",
      SIDES.left.attribute,
      SIDES.right.attribute,
    ],
  });
  return () => observer.disconnect();
}
