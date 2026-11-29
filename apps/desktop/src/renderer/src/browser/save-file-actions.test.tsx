import { isHTMLTag } from "@pond/ui/dom";
import { WebFileQuerySchema } from "@shared/web-files-contracts";
import { afterEach, expect, it } from "vitest";
import { createBrowserFiles } from "./files";
import type { DeviceClipboard } from "./files";

afterEach(() => {
  document.body.replaceChildren();
});

function picker() {
  const input = document.querySelector('input[type="file"]');
  if (!isHTMLTag(input, "input"))
    throw new Error("Missing visiting-device picker");
  return input;
}

type ClipboardRead = Awaited<ReturnType<DeviceClipboard["read"]>>;

/** A visiting device that records each upload, clipboard read, and host request it makes. */
function visitingDevice(input: {
  upload?: () => Response;
  clipboard?: Array<() => Promise<ClipboardRead>>;
  headers?: Record<string, string>;
}) {
  const uploads: Array<string> = [];
  const requests: Array<[string, string | undefined]> = [];
  const reads = [...(input.clipboard ?? [])];
  let clipboardReads = 0;
  const clipboard: DeviceClipboard = {
    read: async () => {
      clipboardReads++;
      const next = reads.shift();
      if (!next) throw new Error("This test expects no clipboard read.");
      return next();
    },
    readText: async () => "",
    write: async () => {},
    writeText: async () => {},
  };
  const adapter = createBrowserFiles({
    fetch: async (path) => {
      uploads.push(String(path));
      if (!input.upload) throw new Error("This test expects no upload.");
      return input.upload();
    },
    clipboard: () => clipboard,
    request: async (path, body) => {
      requests.push([path, body]);
      return { ok: true };
    },
    headers: () => input.headers ?? {},
  });
  return {
    adapter,
    uploads,
    requests,
    get clipboardReads() {
      return clipboardReads;
    },
  };
}

it.each([
  {
    name: "saves.setCustomThumbnail",
    filename: "chosen.png",
    accept: "image/*,.heic,.heif,.jxl,.tif,.tiff",
  },
  { name: "saves.replaceFile", filename: "chosen.png", accept: "" },
  {
    name: "saves.loadSubtitles",
    filename: "captions.srt",
    accept: ".vtt,.srt",
  },
] as const)(
  "$name chooses on this device and sends only a Library-bound upload ticket",
  async ({ name, filename, accept }) => {
    const token = "iris-upload:11111111-1111-4111-8111-111111111111";
    const file = new File(["chosen bytes"], filename);
    const { adapter, uploads, requests } = visitingDevice({
      upload: () => Response.json({ token, name: file.name, size: file.size }),
      headers: { "x-iris-library": "active-library" },
    });
    const pending = adapter.query(name, { id: "save" });
    const input = picker();
    expect(input.multiple).toBe(false);
    expect(input.accept).toBe(accept);
    Object.defineProperty(input, "files", { value: [file] });
    input.dispatchEvent(new Event("change"));
    expect(await pending).toEqual({ ok: true });
    expect(input.isConnected).toBe(false);
    expect(
      WebFileQuerySchema.parse(JSON.parse(requests[0]?.[1] ?? "{}")),
    ).toEqual({ name, params: { id: "save", paths: [token] } });
    expect(uploads).toHaveLength(1);
  },
);

it.each([
  "saves.setCustomThumbnail",
  "saves.replaceFile",
  "saves.loadSubtitles",
] as const)("cancelling %s never uploads or changes the host", async (name) => {
  const { adapter, uploads, requests } = visitingDevice({});
  const pending = adapter.query(name, { id: "save" });
  picker().dispatchEvent(new Event("cancel"));
  expect(await pending).toEqual({ ok: false, reason: "cancelled" });
  expect(requests).toEqual([]);
  expect(uploads).toEqual([]);
});

it("reads the visiting clipboard instead of the Mac clipboard for a thumbnail", async () => {
  const token = "iris-upload:22222222-2222-4222-8222-222222222222";
  const image = new Blob(["clipboard image"], { type: "image/png" });
  const device = visitingDevice({
    upload: () =>
      Response.json({ token, name: "Clipboard image", size: image.size }),
    clipboard: [
      async () => [
        { types: ["text/plain", "image/png"], getType: async () => image },
      ],
    ],
  });
  await expect(
    device.adapter.query("saves.setThumbnailFromClipboard", { id: "save" }),
  ).resolves.toEqual({ ok: true });
  expect(device.clipboardReads).toBe(1);
  expect(
    WebFileQuerySchema.parse(JSON.parse(device.requests[0]?.[1] ?? "{}")),
  ).toEqual({
    name: "saves.setThumbnailFromClipboard",
    params: { id: "save", paths: [token] },
  });
});

it("retains clipboard denial and empty-clipboard outcomes without a native fallback", async () => {
  const { adapter, requests } = visitingDevice({
    clipboard: [
      async () => [],
      async () => {
        throw new DOMException(
          "Clipboard permission denied",
          "NotAllowedError",
        );
      },
    ],
  });
  await expect(
    adapter.query("saves.setThumbnailFromClipboard", { id: "save" }),
  ).resolves.toEqual({ ok: false, error: "clipboard_empty" });
  await expect(
    adapter.query("saves.setThumbnailFromClipboard", { id: "save" }),
  ).resolves.toMatchObject({
    ok: false,
    error: expect.stringContaining("Allow clipboard access"),
  });
  expect(requests).toEqual([]);
});
