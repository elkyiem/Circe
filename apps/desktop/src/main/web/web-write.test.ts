import { expect, it } from "vitest";
import { withMutationScope } from "../core/executor";
import { serialized } from "../core/note-file";
import { runWebWrite } from "./web-write";

/** Like every Note write: it holds the Note's lock, then commits through the mutation queue. */
const writeNote = (reach: Promise<void>, by: string) =>
  serialized("note", async () => {
    await reach;
    return withMutationScope(async () => by);
  });

it("doesn't freeze every edit when a browser and the Mac write one Note at once", async () => {
  const { promise: macCommits, resolve: commit } =
    Promise.withResolvers<void>();
  const mac = writeNote(macCommits, "mac");
  const browser = runWebWrite("saves.writeNote", () =>
    writeNote(Promise.resolve(), "browser"),
  );
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  commit();

  await expect(mac).resolves.toBe("mac");
  await expect(browser).resolves.toBe("browser");
  await expect(withMutationScope(async () => "next")).resolves.toBe("next");
});
