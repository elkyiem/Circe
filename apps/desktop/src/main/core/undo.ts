import { randomUUID } from "node:crypto";
import { inverse } from "@pond/schema/tx";
import type { Transaction } from "@pond/schema/tx";
import type { UndoLatestResult, UndoStepOutcome } from "@shared/wire";
import log from "electron-log/main.js";
import { IPC } from "../../shared/constants";
import type { HistoryState } from "../../shared/history-contracts";
import { besideLibrary } from "../db";
import { broadcast } from "../lib/broadcast";
import { resolvePaths } from "../paths";
import { executeBatch, mutationsSettled, withMutationScope } from "./executor";

const MAX_HISTORY = 200;

/** Work outside the Library database that a step undoes and redoes with its transactions. */
export interface UndoEffects {
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

interface UndoStep {
  id: string;
  transactions: Array<Transaction>;
  effects?: UndoEffects;
}

/** The transactions already committed, so a failed side effect is logged rather than reported as a failed step. */
async function runEffect(
  effect: (() => Promise<void>) | undefined,
): Promise<void> {
  try {
    await effect?.();
  } catch (error) {
    log.warn("[pond undo] side effect failed", error);
  }
}

export function createUndoHistory(
  commit: (transactions: Array<Transaction>) => Promise<void>,
  changed?: (state: HistoryState) => void,
  createId: () => string = randomUUID,
  /** Resolves once changes already in flight have recorded their steps, so Undo never reverses the step before the latest. */
  settled: () => Promise<void> = async () => {},
  initialRevision = 0,
) {
  const undoStack: Array<UndoStep> = [];
  const redoStack: Array<UndoStep> = [];
  let epoch = 0;
  let revision = initialRevision;
  /** How many changes were ever recorded, to tell when one lands while a step commits. */
  let recorded = 0;
  let commandTail = Promise.resolve();
  let pending: { kind: "undo" | "redo"; epoch: number } | null = null;
  /** A popped step remains part of the committed history until its write settles. */
  function canUndo() {
    return (
      undoStack.length > 0 ||
      (pending?.kind === "undo" && pending.epoch === epoch)
    );
  }
  function canRedo() {
    return (
      redoStack.length > 0 ||
      (pending?.kind === "redo" && pending.epoch === epoch)
    );
  }
  function publish() {
    try {
      changed?.({
        revision,
        canUndo: canUndo(),
        canRedo: canRedo(),
      });
    } catch (error) {
      log.warn("[pond undo] history observer failed", error);
    }
  }
  function serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = commandTail.then(settled).then(operation);
    commandTail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  /** Puts a step back in the undo stack, below any change recorded since `since`. */
  function restore(step: UndoStep, since: number): void {
    const newer = Math.min(recorded - since, undoStack.length);
    undoStack.splice(undoStack.length - newer, 0, step);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
  }
  /** Keeps a step for Redo, unless a change recorded since `since` already cleared Redo. */
  function keepForRedo(step: UndoStep, since: number): void {
    if (recorded === since) redoStack.push(step);
  }
  async function move(kind: "undo" | "redo", step: UndoStep): Promise<boolean> {
    const started = epoch;
    const since = recorded;
    const [back, forward] =
      kind === "undo" ? [restore, keepForRedo] : [keepForRedo, restore];
    pending = { kind, epoch: started };
    try {
      await commit(
        kind === "undo"
          ? [...step.transactions].reverse().map((item) => {
              const reverse = inverse(item);
              return {
                ...reverse,
                meta: { ...reverse.meta, actorReason: "undo" },
              };
            })
          : step.transactions.map((item) => ({
              ...item,
              meta: { ...item.meta, actorReason: "redo" },
            })),
      );
      await runEffect(
        kind === "undo" ? step.effects?.undo : step.effects?.redo,
      );
      if (epoch === started) {
        forward(step, since);
        pending = null;
        revision++;
        publish();
      }
      return true;
    } catch (error) {
      log.warn(`[pond ${kind}] failed`, error);
      if (epoch === started) {
        back(step, since);
        pending = null;
        publish();
      }
      return false;
    } finally {
      pending = null;
    }
  }
  function latest(
    kind: "undo" | "redo",
    expectedRevision?: number,
  ): Promise<UndoLatestResult> {
    return serialize(async () => {
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        return { ok: false, step: null };
      }
      const step = (kind === "undo" ? undoStack : redoStack).pop();
      if (!step) return { ok: false, step: null };
      return { ok: await move(kind, step), step: step.id };
    });
  }
  return {
    record(
      transactions: Array<Transaction>,
      effects?: UndoEffects,
    ): string | null {
      if (!transactions.length) {
        return null;
      }
      const id = createId();
      recorded += 1;
      undoStack.push({
        id,
        transactions: structuredClone(transactions),
        effects,
      });
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack.length = 0;
      revision++;
      publish();
      return id;
    },
    clear: (): void => {
      epoch++;
      undoStack.length = 0;
      redoStack.length = 0;
      revision++;
      publish();
    },
    undoLatest: (expectedRevision?: number) => latest("undo", expectedRevision),
    redoLatest: (expectedRevision?: number) => latest("redo", expectedRevision),
    undo: async (expectedRevision?: number): Promise<boolean> =>
      (await latest("undo", expectedRevision)).ok,
    redo: async (expectedRevision?: number): Promise<boolean> =>
      (await latest("redo", expectedRevision)).ok,
    /** Reverses one recorded step only while it is still the latest change; an already-undone step reports `done`. */
    undoStep: (id: string): Promise<UndoStepOutcome> =>
      serialize(async () => {
        if (redoStack.at(-1)?.id === id) {
          return "done";
        }
        if (undoStack.at(-1)?.id !== id) {
          return "stale";
        }
        const step = undoStack.pop();
        if (!step) return "stale";
        return (await move("undo", step)) ? "done" : "failed";
      }),
    /** Reapplies one undone step only while it is still the latest undo; an already-redone step reports `done`. */
    redoStep: (id: string): Promise<UndoStepOutcome> =>
      serialize(async () => {
        if (undoStack.at(-1)?.id === id) {
          return "done";
        }
        if (redoStack.at(-1)?.id !== id) {
          return "stale";
        }
        const step = redoStack.pop();
        if (!step) return "stale";
        return (await move("redo", step)) ? "done" : "failed";
      }),
    canUndo,
    canRedo,
    revision: (): number => revision,
  };
}
type UndoHistory = ReturnType<typeof createUndoHistory>;

/**
 * Each Library has its own history. The window's Undo is the open Library's, so a change
 * made in a Library this process only visits never replays in the open one.
 */
const histories = new Map<string, UndoHistory>();
/** A new history counts on from the ones forgotten, so a stale browser tab never matches its revision. */
let lastRevision = 0;

function history(): UndoHistory {
  const id = resolvePaths().libraryId;
  let found = histories.get(id);
  if (!found) {
    found = createUndoHistory(
      async (transactions) => {
        await executeBatch(transactions);
      },
      (state) => broadcast(IPC.historyChanged, state),
      randomUUID,
      mutationsSettled,
      lastRevision,
    );
    histories.set(id, found);
  }
  return found;
}

export function recordForUndo(transaction: Transaction): string | null {
  return history().record([transaction]);
}
export function recordBatchForUndo(
  transactions: Array<Transaction>,
  effects?: UndoEffects,
): string | null {
  return history().record(transactions, effects);
}
export const undoLatest = (expectedRevision?: number) =>
  withMutationScope(() => history().undoLatest(expectedRevision));
export const redoLatest = (expectedRevision?: number) =>
  withMutationScope(() => history().redoLatest(expectedRevision));
export const undo = (expectedRevision?: number) =>
  withMutationScope(() => history().undo(expectedRevision));
export const redo = (expectedRevision?: number) =>
  withMutationScope(() => history().redo(expectedRevision));
export const undoStep = (id: string) =>
  withMutationScope(() => history().undoStep(id));
export const redoStep = (id: string) =>
  withMutationScope(() => history().redoStep(id));
export const canUndo: UndoHistory["canUndo"] = () => history().canUndo();
export const canRedo: UndoHistory["canRedo"] = () => history().canRedo();
export const undoRevision: UndoHistory["revision"] = () => history().revision();

/**
 * Forgets the steps of the Library the first window shows, and of any this process only
 * visited: the Library changed under them. A Library a second window shows keeps its own.
 */
export function clearUndoHistory(): void {
  for (const libraryId of histories.keys()) {
    if (!besideLibrary(libraryId)) forgetUndoHistory(libraryId);
  }
}

/** Forgets one Library's steps: its window closed. */
export function forgetUndoHistory(libraryId: string): void {
  const forgotten = histories.get(libraryId);
  forgotten?.clear();
  lastRevision = Math.max(lastRevision, forgotten?.revision() ?? 0);
  histories.delete(libraryId);
}
