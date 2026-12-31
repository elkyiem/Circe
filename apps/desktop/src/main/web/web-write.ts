import type { WebQueryName } from "../../shared/web-capabilities";
import { withMutationScope } from "../core/executor";

/**
 * Writes that wait on a lock of their own (one cover render per Save, one queue
 * per Note or for Excerpts) and commit through the mutation queue while they
 * hold it. Taking the queue first, as other writes do here, would deadlock with
 * the same work started in the Mac's window: each side holds what the other needs.
 */
const OWN_LOCK_WRITES = new Set<WebQueryName>([
  "saves.ensureTextCover",
  "saves.writeNote",
  "saves.retitleNote",
  "saves.restoreNoteVersion",
  "saves.appendNote",
  "saves.extractNote",
  "saves.lockNote",
  "saves.removeNoteLock",
  "excerpts.comment",
  "excerpts.createMedia",
  "excerpts.createText",
  "excerpts.delete",
  "excerpts.deleteComment",
  "excerpts.editComment",
  "excerpts.moveToSource",
  "excerpts.undo",
  "excerpts.updateFromSource",
  /** Adding a folder stops the watchers first, and a scan that is importing commits through the queue. */
  "autoImport.addLink",
  "autoImport.cancelLink",
]);

/** Runs a browser's write in the mutation queue, unless the write queues its own commits. */
export function runWebWrite<T>(
  name: WebQueryName,
  write: () => Promise<T>,
): Promise<T> {
  return OWN_LOCK_WRITES.has(name) ? write() : withMutationScope(write);
}
