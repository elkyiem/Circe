import log from "electron-log/main.js";

export class LibraryTransitionError extends Error {
  constructor(
    message = "The Library is reopening. Reconnect when it is ready.",
  ) {
    super(message);
  }
}

/**
 * Circé: the browser's door to the open Library. Pond keeps each call in the Library it
 * started in, but knows nothing of browsers: a Library changes only once their requests
 * have ended, and none starts meanwhile.
 */
export function createLibraryAccess() {
  const waiting = new Set<() => void>();
  const reopened = new Set<() => void>();
  let requests = 0;
  let changing = false;

  function assertOpen() {
    if (changing) throw new LibraryTransitionError();
  }

  function requestsEnded(timeoutMs: number): Promise<void> {
    if (requests === 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        waiting.delete(done);
        resolve();
      };
      const timer = setTimeout(() => {
        waiting.delete(done);
        reject(
          new LibraryTransitionError(
            "Finish or cancel the current Library action, then try again.",
          ),
        );
      }, timeoutMs);
      waiting.add(done);
    });
  }

  return {
    onReopen(listener: () => void) {
      reopened.add(listener);
      return () => {
        reopened.delete(listener);
      };
    },
    isOpen: () => !changing,
    assertOpen,
    async run<T>(request: () => Promise<T>): Promise<T> {
      assertOpen();
      requests += 1;
      try {
        return await request();
      } finally {
        requests -= 1;
        if (requests === 0) for (const done of waiting) done();
      }
    },
    /** Calls must take turns: Pond's queue of location changes sees to that. */
    async transition<T>(change: {
      operation: () => Promise<T>;
      drainTimeoutMs?: number;
    }): Promise<T> {
      changing = true;
      try {
        await requestsEnded(change.drainTimeoutMs ?? 15_000);
        return await change.operation();
      } finally {
        changing = false;
        for (const listener of reopened) {
          try {
            listener();
          } catch (error) {
            log.error("[circe] Library resume subscriber failed", error);
          }
        }
      }
    },
  };
}

export const libraryAccess = createLibraryAccess();
