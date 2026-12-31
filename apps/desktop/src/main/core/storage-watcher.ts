import log from "electron-log/main.js";
import { IPC } from "../../shared/constants";
import { outsideLibrary } from "../database/guest";
import { broadcast } from "../lib/broadcast";
import { labelWork } from "../lib/main-thread-work";
import { inSecondWindowLibrary } from "./open-library";
import { getPrefs } from "./prefs";
import { getStorageSnapshot } from "./storage-stats";
import {
  createStorageWatcher,
  unmeasuredStorage,
} from "./storage-watcher-owner";
import { cancelAllSyncs } from "./sync/sync-status";

const owner = createStorageWatcher({
  preferences: async () => (await getPrefs()).storage,
  snapshot: () => labelWork("storage-guard", getStorageSnapshot),
  publish: (status) => broadcast(IPC.storageStatus, status),
  pauseSync: cancelAllSyncs,
  warn: (error) => log.warn("[pond storage-watcher] tick failed", error),
});

export const isSyncBlockedByStorageGuard = owner.syncBlocked;
export const isAutoVideoBlockedByStorageGuard = owner.videoBlocked;
/** The guard measures the first window's Library. A second window's reads as not measured. */
export const getStorageGuardState = () =>
  inSecondWindowLibrary() ? unmeasuredStorage() : owner.state();
/** Settings can start this from a Library's query; it watches whichever Library is open. */
export const applyStorageWatcherPrefs = () => outsideLibrary(owner.apply);
export const startStorageWatcher = () => outsideLibrary(owner.apply);
export const stopStorageWatcher = owner.stop;
