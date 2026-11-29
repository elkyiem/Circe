import {
  WebFileImportSchema,
  WebFileQuerySchema,
  WebImportRelativePathsSchema,
} from "@shared/web-files-contracts";
import { expect, it } from "vitest";
import { createBrowserFiles } from "./files";
import type { DeviceClipboard } from "./files";

/** A visiting device whose clipboard holds only what the test copied into it. */
function deviceClipboard(
  items: Awaited<ReturnType<DeviceClipboard["read"]>>,
): DeviceClipboard {
  return {
    read: async () => items,
    readText: async () => "",
    write: async () => {},
    writeText: async () => {},
  };
}

/** Lets concurrent uploads overlap the way a real network round trip would. */
function nextTask() {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 1);
  });
}

it("retains clipboard import origin through the visiting-device upload boundary", async () => {
  const token = "iris-upload:11111111-1111-4111-8111-111111111111";
  const clipboard = deviceClipboard([
    {
      types: ["image/png"],
      getType: async () => new Blob(["pixels"], { type: "image/png" }),
    },
  ]);
  const bodies: Array<string | undefined> = [];
  const adapter = createBrowserFiles({
    fetch: async () =>
      Response.json({ token, name: "Pasted image.png", size: 6 }),
    clipboard: () => clipboard,
    request: async (_path, body) => {
      bodies.push(body);
      return { ok: true, ids: [] };
    },
    headers: () => ({}),
  });
  await adapter.query("saves.importClipboard", {});
  const prepared = WebFileQuerySchema.parse(JSON.parse(bodies[0] ?? "{}"));
  expect(prepared.name).toBe("saves.importFiles");
  expect(WebFileImportSchema.parse(prepared.params)).toMatchObject({
    paths: [token],
    origin: "clipboard",
  });
  expect(WebFileImportSchema.parse({ paths: [token] }).origin).toBe("files");
  expect(() =>
    WebFileImportSchema.parse({ paths: [token], origin: "eagle" }),
  ).toThrow();
});

it("uploads a large selection within host admission limits and retains directory names", async () => {
  let active = 0;
  let peak = 0;
  let completed = 0;
  const uploadedSizes: Array<number> = [];
  const bodies: Array<string | undefined> = [];
  const adapter = createBrowserFiles({
    fetch: async (_url, init) => {
      active++;
      peak = Math.max(peak, active);
      if (active > 8)
        return Response.json({ error: "Too many uploads" }, { status: 422 });
      await nextTask();
      active--;
      const id = ++completed;
      const body = await new Response(init?.body).blob();
      uploadedSizes.push(body.size);
      return Response.json({
        token: `iris-upload:${String(id).padStart(8, "0")}-1111-4111-8111-111111111111`,
        name: "same.png",
        size: body.size,
      });
    },
    clipboard: () => deviceClipboard([]),
    request: async (_path, body) => {
      bodies.push(body);
      return { ok: true, ids: [] };
    },
    headers: () => ({}),
  });
  const paths = Array.from({ length: 12 }, (_, index) => {
    const file = new File(["original bytes"], "same.png", {
      type: "image/png",
    });
    Object.defineProperty(file, "webkitRelativePath", {
      value: `Picked/Subfolder ${index}/same.png`,
    });
    return adapter.pathForFile(file);
  });
  await adapter.query("saves.importFiles", { paths });
  expect(completed).toBe(12);
  expect(peak).toBeLessThanOrEqual(8);
  expect(uploadedSizes).toEqual(
    Array.from({ length: 12 }, () => "original bytes".length),
  );
  const prepared = WebFileQuerySchema.parse(JSON.parse(bodies[0] ?? "{}"));
  expect(prepared.params.paths).toHaveLength(12);
  expect(
    Object.values(
      WebImportRelativePathsSchema.parse(prepared.params.relativePaths),
    ),
  ).toEqual(
    Array.from(
      { length: 12 },
      (_, index) => `Picked/Subfolder ${index}/same.png`,
    ),
  );
  await adapter.query("saves.importFiles", { paths });
  expect(completed).toBe(12);
});
