import { expect, it } from "vitest";
import { createCanvasClient } from "./canvas-client";
import type { CanvasClientParams } from "./canvas-client";

const content = {
  viewport: { x: 0, y: 0, zoom: 1 },
  grid: true,
  items: [],
  connectors: [],
};
const snapshot = (version = "a".repeat(64)) => ({
  id: "board",
  name: "Board",
  createdAt: 1,
  updatedAt: 1,
  ...content,
  contentVersion: version,
});

it("serializes reads and writes against acknowledged versions in both UI transports", async () => {
  const held = Promise.withResolvers<void>();
  const firstUpdateStarted = Promise.withResolvers<void>();
  const calls: Array<[string, CanvasClientParams]> = [];
  const request = async (name: string, params: CanvasClientParams) => {
    calls.push([name, params]);
    if (name === "canvases.get") return snapshot();
    if (calls.filter(([called]) => called === "canvases.update").length === 1) {
      firstUpdateStarted.resolve();
      await held.promise;
    }
    return {
      ok: true,
      updatedAt: 2,
      contentVersion:
        params.expectedContent === "a".repeat(64)
          ? "b".repeat(64)
          : "c".repeat(64),
    };
  };
  const client = createCanvasClient(request);
  await client.query("canvases.get", { id: "board" });
  const first = client.query("canvases.update", { id: "board", content });
  const second = client.query("canvases.update", { id: "board", content });
  await firstUpdateStarted.promise;
  expect(calls).toHaveLength(2);
  held.resolve();
  await Promise.all([first, second]);
  expect(calls[1]?.[1].expectedContent).toBe("a".repeat(64));
  expect(calls[2]?.[1].expectedContent).toBe("b".repeat(64));
});

it("requires a fresh read after an uncertain write and recovers its queue", async () => {
  const calls: Array<string> = [];
  const request = async (name: string) => {
    calls.push(name);
    if (name === "canvases.get") return snapshot();
    throw new Error("Connection lost");
  };
  const client = createCanvasClient(request);
  await client.query("canvases.get", { id: "board" });
  await expect(
    client.query("canvases.update", { id: "board", content }),
  ).rejects.toThrow("Connection lost");
  await expect(
    client.query("canvases.update", { id: "board", content }),
  ).rejects.toThrow("Reload");
  expect(calls).toHaveLength(2);
  await client.query("canvases.get", { id: "board" });
  await expect(
    client.query("canvases.update", { id: "board", content }),
  ).rejects.toThrow("Connection lost");
  expect(calls).toHaveLength(4);
});
