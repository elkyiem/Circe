import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import log from "electron-log/main.js";
import {
  onLibraryDisplaced,
  refreshLibraryPlacement,
} from "../lib/library-placement";
import { libraryRoot } from "../paths";
import { libraryAccess } from "./library-access";
import { reconcileLibrary } from "./scan";

const WATCH_INTERVAL_MS = 5000;

function noop(): void {}

/** Notice when the open library folder disappears or is replaced while Pond is running. */
export function startLibraryDisplacementWatch(): () => void {
  let stop: () => void = noop;
  const start = () => {
    stop();
    stop = watchOpenLibrary();
  };
  /** A web host opens another Library in place. Rebind after paths and the anchor change. */
  const detach = libraryAccess.onReopen(start);
  start();
  return () => {
    detach();
    stop();
  };
}

function watchOpenLibrary(): () => void {
  let watcher: FSWatcher | null = null;
  let awaitingReturn = false;
  let warned = false;
  const stopNotices = onLibraryDisplaced(() => {
    if (!libraryAccess.isOpen()) return;
    awaitingReturn = true;
    void reconcileLibrary().catch((cause: unknown) =>
      log.warn("[pond library] couldn't mark saves with missing files", cause),
    );
  });

  const check = (): void => {
    if (!libraryAccess.isOpen()) return;
    const root = libraryRoot();
    const placement = refreshLibraryPlacement(root);
    if (placement === "present" && awaitingReturn) {
      awaitingReturn = false;
      void reconcileLibrary().catch((cause: unknown) =>
        log.warn(
          "[pond library] couldn't restore saves after the folder returned",
          cause,
        ),
      );
    }
    if (!watcher && placement !== "missing") arm();
  };

  const arm = (): void => {
    watcher?.close();
    watcher = null;
    try {
      watcher = watch(libraryRoot(), () => check());
      watcher.on("error", () => {
        watcher?.close();
        watcher = null;
      });
      warned = false;
    } catch (error) {
      if (!warned) {
        warned = true;
        log.warn("[pond library] displacement watch unavailable", error);
      }
    }
  };

  arm();
  check();
  const timer = setInterval(check, WATCH_INTERVAL_MS);
  timer.unref();
  return () => {
    stopNotices();
    watcher?.close();
    clearInterval(timer);
  };
}
