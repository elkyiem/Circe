import { expect, it } from "vitest";
import { createLibraryAccess, LibraryTransitionError } from "./library-access";

it("refuses new requests and changes the Library only once running ones have ended", async () => {
  const access = createLibraryAccess();
  const read = Promise.withResolvers<void>();
  const events: Array<string> = [];
  const pending = access.run(async () => {
    events.push("read");
    await read.promise;
    events.push("read settled");
  });
  const transition = access.transition({
    operation: async () => {
      events.push("rename");
    },
  });
  await expect(access.run(async () => "late read")).rejects.toBeInstanceOf(
    LibraryTransitionError,
  );
  expect(events).toEqual(["read"]);
  read.resolve();
  await Promise.all([pending, transition]);
  expect(events).toEqual(["read", "read settled", "rename"]);
  await expect(access.run(async () => "new read")).resolves.toBe("new read");
});

it("restores admission if the change fails", async () => {
  const access = createLibraryAccess();
  await expect(
    access.transition({
      operation: async () => {
        throw new Error("rename failed");
      },
    }),
  ).rejects.toThrow("rename failed");
  await expect(access.run(async () => "usable")).resolves.toBe("usable");
});

it("returns to normal operation when an unfinished request prevents draining", async () => {
  const access = createLibraryAccess();
  const finish = Promise.withResolvers<void>();
  const reading = access.run(() => finish.promise);
  let changed = false;
  try {
    await expect(
      access.transition({
        operation: async () => {
          changed = true;
        },
        drainTimeoutMs: 1,
      }),
    ).rejects.toThrow("Finish or cancel the current Library action");
    expect(changed).toBe(false);
    await expect(access.run(async () => "ready")).resolves.toBe("ready");
  } finally {
    finish.resolve();
    await reading;
  }
});
