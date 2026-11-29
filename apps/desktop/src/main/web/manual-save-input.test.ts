import { expect, it } from "vitest";
import { classifyManualSave } from "../core/manual-import";
import { prepareWebManualSave } from "./manual-save-input";

it("preserves an empty Note's explicit text type so the native importer accepts it", async () => {
  const resolved: Array<string> = [];
  const resolveUpload = async (token: string) => {
    resolved.push(token);
    return { id: "unused", path: "unused" };
  };
  const input = await prepareWebManualSave(
    { title: null, note: null, mediaType: "text" },
    resolveUpload,
  );
  expect(input).toMatchObject({ title: null, note: null, mediaType: "text" });
  expect(resolved).toEqual([]);
  expect(
    classifyManualSave({
      hasFiles: false,
      hasUrl: false,
      onlyTextFiles: false,
      title: input.title ?? null,
      textBody: input.note ?? null,
      mediaType: input.mediaType,
      importedType: null,
    }),
  ).toEqual({ ok: true, isTextSave: true, mediaType: "text" });
});

it("retains media metadata while resolving only Library-bound upload tickets", async () => {
  const token = "iris-upload:11111111-1111-4111-8111-111111111111";
  const resolved: Array<string> = [];
  const resolveUpload = async (ticket: string) => {
    resolved.push(ticket);
    return { id: "host-ticket", path: "/isolated/upload/image.png" };
  };
  const input = await prepareWebManualSave(
    {
      title: "Device image",
      note: "Original note",
      tags: ["fixture"],
      filePaths: [token],
      mediaType: "image",
      width: 320,
      height: 200,
      sourceId: "untrusted-source-identity",
    },
    resolveUpload,
  );
  expect(resolved).toEqual([token]);
  expect(input).toEqual({
    title: "Device image",
    url: null,
    note: "Original note",
    tags: ["fixture"],
    filePaths: ["/isolated/upload/image.png"],
    sourceId: "web-upload:host-ticket",
    mediaType: "image",
    width: 320,
    height: 200,
  });
});

it("rejects host paths, unknown media types and unavailable upload tickets", async () => {
  const resolved: Array<string> = [];
  const resolveUpload = async (token: string) => {
    resolved.push(token);
    throw new Error("Upload expired");
  };
  await expect(
    prepareWebManualSave({ filePaths: ["/host/private.png"] }, resolveUpload),
  ).rejects.toThrow();
  await expect(
    prepareWebManualSave({ mediaType: "unknown" }, resolveUpload),
  ).rejects.toThrow();
  expect(resolved).toEqual([]);
  await expect(
    prepareWebManualSave(
      { filePaths: ["iris-upload:11111111-1111-4111-8111-111111111111"] },
      resolveUpload,
    ),
  ).rejects.toThrow("Upload expired");
});
