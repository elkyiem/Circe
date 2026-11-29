import { isHTMLTag } from "@pond/ui/dom";
import { WebFileQuerySchema } from "@shared/web-files-contracts";
import type { WebValue } from "@shared/web-serialization";
import { afterEach, expect, it } from "vitest";
import { createBrowserFiles } from "./files";

afterEach(() => {
  document.body.replaceChildren();
});

function picker() {
  const input = document.querySelector('input[type="file"]');
  if (!isHTMLTag(input, "input")) throw new Error("Missing device picker");
  return input;
}

/** A visiting device that records each upload and host request it makes. */
function visitingDevice(input: {
  upload?: () => Response;
  reply: WebValue;
  headers?: Record<string, string>;
}) {
  const uploads: Array<string> = [];
  const requests: Array<[string, string | undefined]> = [];
  const adapter = createBrowserFiles({
    fetch: async (path) => {
      uploads.push(String(path));
      if (!input.upload) throw new Error("This test expects no upload.");
      return input.upload();
    },
    clipboard: () => navigator.clipboard,
    request: async (path, body) => {
      requests.push([path, body]);
      return input.reply;
    },
    headers: () => input.headers ?? {},
  });
  return { adapter, uploads, requests };
}

it("chooses one visiting-device logo and sends only its upload ticket to the host", async () => {
  const token = "iris-upload:11111111-1111-4111-8111-111111111111";
  const file = new File(["image bytes"], "personal logo.png", {
    type: "image/png",
  });
  const icon = "data:image/png;base64,aWNvbg==";
  const { adapter, uploads, requests } = visitingDevice({
    upload: () => Response.json({ token, name: file.name, size: file.size }),
    reply: { ok: true, icon },
    headers: { "x-iris-library": "test-library" },
  });
  expect(adapter.handles("library.identity.pickIcon")).toBe(true);
  const pending = adapter.query("library.identity.pickIcon", {});
  const input = picker();
  expect(input.multiple).toBe(false);
  expect(input.accept).toContain(".png");
  Object.defineProperty(input, "files", { value: [file] });
  input.dispatchEvent(new Event("change"));
  expect(await pending).toEqual({ ok: true, icon });
  expect(input.isConnected).toBe(false);
  expect(uploads).toHaveLength(1);
  const operation = WebFileQuerySchema.parse(
    JSON.parse(requests[0]?.[1] ?? "{}"),
  );
  expect(operation).toEqual({
    name: "library.identity.pickIcon",
    params: { paths: [token] },
  });
});

it("cancels the logo picker without uploading or changing identity", async () => {
  const { adapter, uploads, requests } = visitingDevice({
    reply: { ok: true },
  });
  const pending = adapter.query("library.identity.pickIcon", {});
  const input = picker();
  input.dispatchEvent(new Event("cancel"));
  expect(await pending).toEqual({ ok: false, reason: "cancelled" });
  expect(input.isConnected).toBe(false);
  expect(uploads).toEqual([]);
  expect(requests).toEqual([]);
});

it("rejects an oversized logo before uploading it", async () => {
  const { adapter, uploads, requests } = visitingDevice({
    reply: { ok: true },
  });
  const pending = adapter.query("library.identity.pickIcon", {});
  const file = new File([new Uint8Array(8 * 1024 * 1024 + 1)], "large.png", {
    type: "image/png",
  });
  Object.defineProperty(picker(), "files", { value: [file] });
  picker().dispatchEvent(new Event("change"));
  await expect(pending).rejects.toThrow("smaller than 8 MB");
  expect(uploads).toEqual([]);
  expect(requests).toEqual([]);
});
