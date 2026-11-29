import { isHTMLTag } from "@pond/ui/dom";
import { expect, it } from "vitest";
import { createBrowserFiles } from "./files";

it("picks a Data Export on the visiting device and sends an opaque upload ticket", async () => {
  const token = "iris-upload:11111111-1111-4111-8111-111111111111";
  const requests: Array<[string, string | undefined]> = [];
  const adapter = createBrowserFiles({
    fetch: async () => Response.json({ token, name: "archive.zip", size: 7 }),
    clipboard: () => navigator.clipboard,
    request: async (path, body) => {
      requests.push([path, body]);
      return {
        ok: true,
        imported: 1,
        skipped: 0,
        failed: 0,
        platforms: ["X"],
        connect: [],
      };
    },
    headers: () => ({}),
  });
  const importing = adapter.query("saves.importDataExport", {});
  const picker = document.querySelector('input[type="file"]');
  expect(picker).toBeInstanceOf(HTMLInputElement);
  if (!isHTMLTag(picker, "input")) throw new Error("No Data Export picker.");
  expect(picker.accept).toContain(".zip");
  Object.defineProperty(picker, "files", {
    value: [new File(["archive"], "archive.zip")],
  });
  picker.dispatchEvent(new Event("change"));
  await expect(importing).resolves.toMatchObject({ ok: true, imported: 1 });
  expect(requests).toEqual([
    [
      "files",
      JSON.stringify({
        name: "saves.importDataExport",
        params: { paths: [token] },
      }),
    ],
  ]);
  expect(document.querySelector('input[type="file"]')).toBeNull();
});
