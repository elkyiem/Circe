import { setTimeout as sleep } from "node:timers/promises";
import type { JsonObject } from "@pond/schema/json";
import type { BrowserWindow } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import type { TransferOptions } from "../../../lib/download-transfer";
import { loadSharp } from "../../../lib/sharp";
import {
  looksLikeAuthWall,
  navigateWithTimeout,
} from "../../refresh/harvest-window/navigation";
import { leaseWindow } from "../../refresh/harvest-window/pool";
import {
  coverCrop,
  SCREENSHOT_MAX_HEIGHT,
  SCREENSHOT_VIEWPORT,
  screenshotHeight,
} from "./page-screenshot-plan";
import { withTimeout } from "./warc-recorder";

const NAV_TIMEOUT_MS = 25_000;
const SETTLE_MS = 1500;
/** Scrolling a 12,000 px page in screen steps, then waiting for its images, fits in this. */
const SCROLL_BUDGET_MS = 30_000;
const IMAGE_WAIT_MS = 5000;
const CDP_TIMEOUT_MS = 10_000;
const CAPTURE_TIMEOUT_MS = 30_000;
const COVER_EDGE = 1024;

export interface PageScreenshot {
  png: Buffer<ArrayBuffer>;
  width: number;
  height: number;
}

export type PageScreenshotResult =
  | { ok: true; shot: PageScreenshot }
  | {
      ok: false;
      reason: "navigate_failed" | "http_error" | "auth_wall" | "capture_failed";
    };

const CapturedSchema = z.object({ data: z.string().min(1) });
const PageHeightSchema = z.number().catch(SCREENSHOT_VIEWPORT.height);

/** Cancel only needs the page gone; the pool's next lease loads the window again. */
function ignoreInterruptedBlank(): void {}

/** Loads the page in a leased hidden window and captures its whole length. */
export async function screenshotPage(
  url: string,
  opts: TransferOptions & { signal: AbortSignal },
): Promise<PageScreenshotResult> {
  const lease = await leaseWindow("web", {
    signal: opts.signal,
    reportActivity: opts.reportActivity,
  });
  const win = lease.win;
  const wc = win.webContents;
  let status: number | null = null;
  const onNavigate = (_event: Electron.Event, _url: string, code: number) => {
    status = code;
  };
  const onAbort = () => {
    if (win.isDestroyed()) return;
    wc.stop();
    void win.loadURL("about:blank").catch(ignoreInterruptedBlank);
  };
  opts.signal.addEventListener("abort", onAbort, { once: true });
  wc.on("did-navigate", onNavigate);
  let attachedHere = false;
  try {
    const navigated = await navigateWithTimeout(win, url, NAV_TIMEOUT_MS);
    opts.signal.throwIfAborted();
    if (!navigated) return { ok: false, reason: "navigate_failed" };
    if (status !== null && status >= 400) {
      return { ok: false, reason: "http_error" };
    }
    if (looksLikeAuthWall(wc.getURL()))
      return { ok: false, reason: "auth_wall" };

    const dbg = wc.debugger;
    if (!dbg.isAttached()) {
      dbg.attach("1.3");
      attachedHere = true;
    }
    await cdp(win, "Emulation.setDeviceMetricsOverride", {
      width: SCREENSHOT_VIEWPORT.width,
      height: SCREENSHOT_VIEWPORT.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await sleep(SETTLE_MS);
    const pageHeight = await settlePage(win);
    opts.signal.throwIfAborted();
    const height = screenshotHeight(pageHeight);
    const png = await captureFullPage(win, height);
    if (!png) return { ok: false, reason: "capture_failed" };
    if (png.byteLength === 0) return { ok: false, reason: "capture_failed" };
    return {
      ok: true,
      shot: { png, width: SCREENSHOT_VIEWPORT.width, height },
    };
  } finally {
    opts.signal.removeEventListener("abort", onAbort);
    if (!win.isDestroyed()) {
      wc.off("did-navigate", onNavigate);
      await cdp(win, "Emulation.clearDeviceMetricsOverride").catch(() => {
        /** The override dies with the page. */
      });
      if (attachedHere) {
        try {
          wc.debugger.detach();
        } catch {
          /** A closed page has detached it already. */
        }
      }
    }
    lease.release();
  }
}

/** CDP commands can hang on a wedged hidden window; the bound keeps the lease from starving the pool. */
async function cdp(
  win: BrowserWindow,
  method: string,
  params?: JsonObject,
): Promise<void> {
  const dbg = win.webContents.debugger;
  await withTimeout(
    params === undefined
      ? dbg.sendCommand(method)
      : dbg.sendCommand(method, params),
    CDP_TIMEOUT_MS,
  );
}

/** Captures beyond the viewport, so screen-height sections keep their on-screen size. */
async function captureFullPage(
  win: BrowserWindow,
  height: number,
): Promise<Buffer<ArrayBuffer> | null> {
  const captured = CapturedSchema.safeParse(
    await withTimeout(
      win.webContents.debugger.sendCommand("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: true,
        clip: {
          x: 0,
          y: 0,
          width: SCREENSHOT_VIEWPORT.width,
          height,
          scale: 1,
        },
      }),
      CAPTURE_TIMEOUT_MS,
    ),
  );
  return captured.success ? Buffer.from(captured.data.data, "base64") : null;
}

/** Lazy images, deferred sections and scroll reveals load only once they have been on screen. */
async function settlePage(win: BrowserWindow): Promise<number> {
  const expr = `(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const pageHeight = () => Math.max(
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0,
    );
    for (const image of document.querySelectorAll('img[loading="lazy"]')) {
      image.loading = "eager";
    }
    const step = window.innerHeight || ${SCREENSHOT_VIEWPORT.height};
    for (let y = 0; y < Math.min(pageHeight(), ${SCREENSHOT_MAX_HEIGHT}); y += step) {
      window.scrollTo(0, y);
      await wait(200);
    }
    window.scrollTo(0, Math.min(pageHeight(), ${SCREENSHOT_MAX_HEIGHT}));
    await wait(300);
    const pending = Array.from(document.images).filter((image) => !image.complete);
    await Promise.race([
      Promise.all(pending.map((image) => new Promise((resolve) => {
        image.addEventListener("load", resolve, { once: true });
        image.addEventListener("error", resolve, { once: true });
      }))),
      wait(${IMAGE_WAIT_MS}),
    ]);
    window.scrollTo(0, 0);
    await wait(300);
    return pageHeight();
  })()`;
  try {
    return PageHeightSchema.parse(
      await withTimeout(
        win.webContents.executeJavaScript(expr, true),
        SCROLL_BUDGET_MS,
      ),
    );
  } catch (error) {
    log.info("[pond pipeline:capture-page] scroll settle failed", error);
    return SCREENSHOT_VIEWPORT.height;
  }
}

export interface RenderedCover {
  bytes: Buffer;
  width: number;
  height: number;
}

/** The top of the page, sized like any other card thumbnail. */
export async function renderScreenshotCover(
  shot: PageScreenshot,
): Promise<RenderedCover | null> {
  const sharp = await loadSharp();
  try {
    const out = await sharp(shot.png, { failOn: "none" })
      .extract(coverCrop(shot))
      .resize({ width: COVER_EDGE, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return { bytes: out.data, width: out.info.width, height: out.info.height };
  } catch (error) {
    log.warn("[pond pipeline:capture-page] cover render failed", error);
    return null;
  }
}
