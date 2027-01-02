import { isHTMLElement } from "@pond/ui/dom";
import { messages } from "@shared/i18n";

const t = messages("library");

const KEY = "circe:first-outline";
const MOST_BOXES = 160;
/** How long the outline may wait for the app, then for the app's first cards. */
const APP_LIMIT_MS = 10_000;
const CARDS_LIMIT_MS = 3000;
/** A page that is neither loading nor showing cards has none to wait for. */
const NO_CARDS_MS = 100;

type Box = [x: number, y: number, width: number, height: number];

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
  cards: Array<Box>;
  labels: Array<Box>;
}

/** Adds the part of an element that shows inside `area`. */
function add(boxes: Array<Box>, element: DOMRect, area: DOMRect): void {
  const left = Math.max(element.left, area.left);
  const top = Math.max(element.top, area.top);
  const width = Math.min(element.right, area.right) - left;
  const height = Math.min(element.bottom, area.bottom) - top;
  if (width > 4 && height > 4 && boxes.length < MOST_BOXES)
    boxes.push([
      Math.round(left),
      Math.round(top),
      Math.round(width),
      Math.round(height),
    ]);
}

function visibleCards(): Array<Box> {
  const boxes: Array<Box> = [];
  const area = document
    .querySelector("[data-library-grid-viewport]")
    ?.getBoundingClientRect();
  if (!area) return boxes;
  for (const card of document.querySelectorAll(
    "[data-library-card] [data-card-thumb]",
  ))
    if (!card.closest("[data-suppressed]"))
      add(boxes, card.getBoundingClientRect(), area);
  return boxes;
}

function visibleLabels(): Array<Box> {
  const boxes: Array<Box> = [];
  const page = new DOMRect(0, 0, innerWidth, innerHeight);
  for (const side of document.querySelectorAll(
    '[data-slot="rail"], [data-slot="left"][data-open]',
  )) {
    const text = document.createTreeWalker(side, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    while (text.nextNode()) {
      range.selectNodeContents(text.currentNode);
      add(boxes, range.getBoundingClientRect(), page);
    }
    for (const icon of side.querySelectorAll("svg, img"))
      add(boxes, icon.getBoundingClientRect(), page);
  }
  return boxes;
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
    cards: visibleCards(),
    labels: visibleLabels(),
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

/** Turns on the stylesheets that vite.browser.config.ts leaves waiting. They keep their place ahead of any loaded later. */
export async function applyStylesheets(): Promise<void> {
  const links = document.querySelectorAll<HTMLLinkElement>(
    'link[rel="stylesheet"][media="not all"]',
  );
  await Promise.all(
    Array.from(links, async (link) => {
      if (!link.sheet)
        await new Promise((resolve) => {
          link.addEventListener("load", resolve);
          link.addEventListener("error", resolve);
        });
      link.media = "all";
    }),
  );
}

export function forgetFirstOutline(): void {
  localStorage.removeItem(KEY);
}

const outline = document.getElementById("first-outline");

/** Whether browser.html drew the outline this page is loading behind. */
export const firstOutlineShown = outline?.hidden === false;

export function removeFirstOutline(): void {
  outline?.remove();
}

/** Calls `onEnd` once the page has its first cards, or something else to show. Returns a function that stops waiting. */
export function followFirstOutline(onEnd: () => void): () => void {
  const root = document.getElementById("root");
  if (!outline || !root) return () => {};
  let limit = window.setTimeout(onEnd, APP_LIMIT_MS);
  let noCards: number | undefined;
  const check = () => {
    if (!root.hasChildNodes()) return;
    if (outline.dataset.cardsOnly === undefined) {
      outline.dataset.cardsOnly = "";
      window.clearTimeout(limit);
      limit = window.setTimeout(onEnd, CARDS_LIMIT_MS);
    }
    const title = root.querySelector("[data-library-grid] h2")?.textContent;
    const loading = title === t("emptyLoadingTitle");
    /** card-shape.css holds a card's shape back for a moment, which here would blink between the outline and the card. */
    for (const picture of root.querySelectorAll<HTMLImageElement>(
      "[data-library-card] canvas + img",
    ))
      picture.style.transition = "none";
    if (
      (title && !loading) ||
      document.querySelector(
        '[data-library-card], [role="alert"], [role="dialog"], [role="alertdialog"]',
      )
    ) {
      onEnd();
    } else if (loading) {
      window.clearTimeout(noCards);
      noCards = undefined;
    } else {
      noCards ??= window.setTimeout(onEnd, NO_CARDS_MS);
    }
  };
  const changes = new MutationObserver(check);
  changes.observe(document.body, { childList: true, subtree: true });
  window.addEventListener("resize", onEnd);
  return () => {
    changes.disconnect();
    window.removeEventListener("resize", onEnd);
    window.clearTimeout(limit);
    window.clearTimeout(noCards);
  };
}
