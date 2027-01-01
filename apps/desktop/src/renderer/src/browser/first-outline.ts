import { isHTMLElement } from "@pond/ui/dom";

const KEY = "circe:first-outline";
const MOST_BLOCKS = 160;

/** Read by the script in browser.html, which runs before any module. */
interface FirstOutline {
  page: string;
  view: [width: number, height: number];
  colors: [window: string, pane: string, border: string, block: string];
  scheme: string;
  /** The panes' distance from each edge of the page, then their radius. */
  panes: [
    top: number,
    right: number,
    bottom: number,
    left: number,
    radius: string,
  ];
  sidebar: number;
  details: number;
  blocks: Array<[x: number, y: number, width: number, height: number]>;
}

function visibleBlocks(): FirstOutline["blocks"] {
  const blocks: FirstOutline["blocks"] = [];
  const add = ({ left, top, width, height }: DOMRect) => {
    const inside =
      top >= 0 && top < innerHeight && left >= 0 && left < innerWidth;
    if (inside && width > 4 && height > 4 && blocks.length < MOST_BLOCKS)
      blocks.push([
        Math.round(left),
        Math.round(top),
        Math.round(width),
        Math.round(height),
      ]);
  };
  for (const card of document.querySelectorAll(
    "[data-library-card] [data-card-thumb]",
  ))
    if (!card.closest("[data-suppressed]")) add(card.getBoundingClientRect());
  for (const side of document.querySelectorAll(
    '[data-slot="rail"], [data-slot="left"][data-open]',
  )) {
    const text = document.createTreeWalker(side, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (text.nextNode()) {
      range.selectNodeContents(text.currentNode);
      add(range.getBoundingClientRect());
    }
    for (const icon of side.querySelectorAll("svg, img"))
      add(icon.getBoundingClientRect());
  }
  return blocks;
}

const slot = (name: string) => document.querySelector(`[data-slot="${name}"]`);

function measure(): FirstOutline | null {
  const frame = slot("window");
  const panes = slot("panes");
  const center = slot("center");
  if (!isHTMLElement(frame) || !isHTMLElement(panes) || !isHTMLElement(center))
    return null;
  const box = panes.getBoundingClientRect();
  const middle = center.getBoundingClientRect();
  const look = getComputedStyle(panes);
  const root = getComputedStyle(document.documentElement);
  return {
    page: location.pathname + location.search,
    view: [innerWidth, innerHeight],
    colors: [
      getComputedStyle(frame).backgroundColor,
      look.backgroundColor,
      look.borderTopColor,
      root.getPropertyValue("--ds-surface-tertiary"),
    ],
    scheme: root.colorScheme,
    panes: [
      box.top,
      innerWidth - box.right,
      innerHeight - box.bottom,
      box.left,
      look.borderTopLeftRadius,
    ],
    sidebar: middle.left - box.left,
    details: box.right - middle.right,
    blocks: visibleBlocks(),
  };
}

/** Keeps the page's outline, never its content, so the next visit can draw it before the app has loaded. */
export function rememberFirstOutline(): void {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "hidden") return;
    const outline = measure();
    try {
      if (outline) localStorage.setItem(KEY, JSON.stringify(outline));
    } catch {
      /** Storage can be full or blocked; the next visit then starts without an outline. */
    }
  });
}

export function forgetFirstOutline(): void {
  localStorage.removeItem(KEY);
}

/** Whether browser.html drew the outline this page is loading behind. */
export const firstOutlineShown =
  document.getElementById("boot")?.hidden === false;
