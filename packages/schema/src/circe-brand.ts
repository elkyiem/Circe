/**
 * Shows "Circé" where upstream's source says "Pond", at build time, so the
 * fork carries no renamed copy to merge on every sync. Only the standalone
 * word changes: identifiers (`PondSchema`, `@pond/ui`, `POND_SANDBOX`) never
 * match, and a file path, bundle or process name keeps the word.
 */

const WORD = /(?:(?<=\\[nrt])|(?<![\w$@-]))Pond(?![\w$])/g;

/** A line that credits or links the original project, or names a process, stays as written. */
const KEPT_LINE = /raphaelsalaja|Raphael Salaja|upstream|serviceName|pond\.so/i;

const BEFORE_KEPT =
  /(?:[/\\~\]]|My |-a |-a "|application "|disk "|"Programs", "|Support", "|"Logs", "|such as `)$/;

const AFTER_KEPT =
  /^(?:\.app|\.exe|\.pond|\/|\\(?![nrt"'`])|[-_]|\.AppImage| Helper| Setup| Extension\.appex| Library\.pond| Library`)/;

const QUOTE = /["'`]/;

/**
 * The word as a whole quoted value is usually a folder, registry or bundle
 * name. These modules use it as a label instead.
 */
const LABEL_MODULES = new Set([
  "apps/desktop/src/main/core/agent/mcp-bundle.ts",
  "apps/desktop/src/main/core/agent/mcp/saves-view.ts",
  "apps/desktop/src/main/core/agent/mcp/server.ts",
  "apps/desktop/src/main/core/share-page/plan.ts",
  "apps/desktop/src/main/ipc/handlers/app.ts",
  "apps/desktop/src/main/tray.ts",
  "apps/desktop/src/renderer/src/features/library/components/library-customize-dialog/icons.tsx",
  "apps/desktop/src/renderer/src/features/library/components/workspace-menu/index.tsx",
  "apps/desktop/src/renderer/src/features/saves/lib/import-feedback.ts",
  "apps/extension/entrypoints/background/badge.ts",
  "apps/extension/entrypoints/background/library.ts",
  "packages/ui/src/logo/index.tsx",
]);

const SOURCE_MODULE = /\.(?:[cm]?[jt]sx?)$/;

function brandLine(line: string, labels: boolean): string {
  if (KEPT_LINE.test(line)) return line;
  return line.replaceAll(WORD, (word, offset: number) => {
    const before = line.slice(0, offset);
    const after = line.slice(offset + word.length);
    if (BEFORE_KEPT.test(before) || AFTER_KEPT.test(after)) return word;
    const quote = before.at(-1) ?? "";
    const wholeValue = QUOTE.test(quote) && after[0] === quote;
    return wholeValue && !labels ? word : "Circé";
  });
}

/** `file` is the module's path from the repository root, with forward slashes. */
export function brandSource(code: string, file: string): string {
  if (!code.includes("Pond")) return code;
  const labels = LABEL_MODULES.has(file);
  return code
    .split("\n")
    .map((line) => brandLine(line, labels))
    .join("\n");
}

/** A Vite plugin for the desktop, browser and extension builds; `root` is the repository root. */
export function circeBrand(root: string) {
  return {
    name: "circe:brand",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      const path = id.split("?")[0] ?? id;
      if (id.includes("?") && !SOURCE_MODULE.test(path)) return null;
      if (!SOURCE_MODULE.test(path) || path.includes("/node_modules/"))
        return null;
      const prefix = `${root.replaceAll("\\", "/").replace(/\/$/, "")}/`;
      const normalized = path.replaceAll("\\", "/");
      if (!normalized.startsWith(prefix)) return null;
      const file = normalized.slice(prefix.length);
      const next = brandSource(code, file);
      return next === code ? null : { code: next, map: null };
    },
    transformIndexHtml(html: string) {
      return brandSource(html, "");
    },
  };
}
