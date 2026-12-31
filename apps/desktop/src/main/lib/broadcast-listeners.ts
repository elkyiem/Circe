import log from "electron-log/main.js";

type BroadcastListener = <Value>(channel: string, payload: Value) => void;
const listeners = new Set<BroadcastListener>();

/** Platform adapters subscribe only to the channels they deliberately expose. */
export function subscribeBroadcast(listener: BroadcastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Browsers show the first window's Library, so they hear only what that window would. */
export function notifyBroadcastListeners<T>(channel: string, payload: T): void {
  for (const listener of listeners) {
    try {
      listener(channel, payload);
    } catch (error) {
      log.error("[pond] broadcast subscriber failed", { channel, error });
    }
  }
}
