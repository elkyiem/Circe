import { brandSource, circeBrand } from "@pond/schema/circe-brand";
import { describe, expect, it } from "vitest";

const UI = "apps/desktop/src/renderer/src/app/example.tsx";

describe("brandSource", () => {
  it("renames the product in interface text", () => {
    expect(brandSource('label: "Open in Pond"', UI)).toBe(
      'label: "Open in Circé"',
    );
    expect(brandSource("<p>Pond's window isn't open.</p>", UI)).toBe(
      "<p>Circé's window isn't open.</p>",
    );
    expect(brandSource(String.raw`"Source: Local\nPond: " + link`, UI)).toBe(
      String.raw`"Source: Local\nCircé: " + link`,
    );
  });

  it("leaves identifiers, packages and settings alone", () => {
    const code = [
      'import { PondSchema } from "@pond/schema";',
      "process.env.POND_SANDBOX;",
      "window.pond.query(name);",
      'const link = "pond://item/a";',
    ].join("\n");
    expect(brandSource(code, UI)).toBe(code);
  });

  it("leaves paths, bundles, processes and release files alone", () => {
    const code = [
      'join(home, "Pond", "My Pond.pond")',
      'join(home, "Library", "Application Support", "Pond")',
      '"/Applications/Pond.app/Contents/MacOS/Pond"',
      String.raw`"C:\Users\ada\AppData\Roaming\Pond"`,
      '"User-Agent": "Pond/1.0"',
      '{ serviceName: "Pond Queue Worker" }',
      "`Pond-${version}-arm64.dmg`",
      'args: ["-gj", "-a", "Pond"]',
    ].join("\n");
    expect(brandSource(code, UI)).toBe(code);
  });

  it("keeps credit to the original project", () => {
    const code =
      '"HTTP-Referer": "https://github.com/raphaelsalaja/pond", // Pond';
    expect(brandSource(code, UI)).toBe(code);
  });

  it("renames a whole quoted value only where the module uses it as a label", () => {
    expect(brandSource('tray.setToolTip("Pond");', UI)).toBe(
      'tray.setToolTip("Pond");',
    );
    expect(
      brandSource('tray.setToolTip("Pond");', "apps/desktop/src/main/tray.ts"),
    ).toBe('tray.setToolTip("Circé");');
  });
});

describe("circeBrand", () => {
  const plugin = circeBrand("/repo");

  it("transforms source modules inside the repository", () => {
    expect(plugin.transform('title: "About Pond"', `/repo/${UI}?v=1`)).toEqual({
      code: 'title: "About Circé"',
      map: null,
    });
  });

  it("skips dependencies, other file types and unchanged modules", () => {
    const code = 'title: "About Pond"';
    expect(plugin.transform(code, "/repo/node_modules/x/index.js")).toBeNull();
    expect(
      plugin.transform(code, "/repo/apps/desktop/a.module.css"),
    ).toBeNull();
    expect(plugin.transform(code, "/elsewhere/index.ts")).toBeNull();
    expect(plugin.transform("const a = 1;", `/repo/${UI}`)).toBeNull();
  });

  it("renames the document title", () => {
    expect(plugin.transformIndexHtml("<title>Pond</title>")).toBe(
      "<title>Circé</title>",
    );
  });
});
