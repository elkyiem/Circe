import log from "electron-log/main.js";
import { electronApi } from "../electron-api";
import { isPondPageUrl } from "./trusted-url";

type BroadcastListener = <Value>(channel: string, payload: Value) => void;
const listeners = new Set<BroadcastListener>();

/** Platform adapters subscribe only to the channels they deliberately expose. */
export function subscribeBroadcast(listener: BroadcastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Each send clones the payload, so hidden harvest, render and extract windows, which never listen, are skipped. */
export function broadcast<T>(channel: string, payload: T): void {
  for (const listener of listeners) {
    try {
      listener(channel, payload);
    } catch (error) {
      log.error("[pond] broadcast subscriber failed", { channel, error });
    }
  }
  for (const win of electronApi.BrowserWindow?.getAllWindows() ?? []) {
    if (
      win.isDestroyed() ||
      win.webContents.isDestroyed() ||
      win.webContents.isCrashed() ||
      win.webContents.mainFrame.detached ||
      !isPondPageUrl(win.webContents.getURL())
    ) {
      continue;
    }
    win.webContents.send(channel, payload);
  }
}
