import { resolve } from "node:path";
import { defineConfig, mergeConfig } from "vite";
import type { Plugin } from "vite";
import { browserPwa } from "./browser-pwa";
import desktop from "./electron.vite.config";
import { startChunks } from "./start-chunk";

const renderer = desktop.renderer ?? {};

const page = (file: string) =>
  resolve(import.meta.dirname, "src/renderer", file);
const browser = page("browser.html");
const others = {
  "browser-preview": page("browser-preview.html"),
  offline: page("offline.html"),
};

/** An active stylesheet in the head holds back the first paint, so these wait for index.tsx and the outline in browser.html shows first. */
function browserFirstOutline(): Plugin {
  return {
    name: "circe-first-outline",
    enforce: "post",
    transformIndexHtml: {
      order: "post",
      handler(html, { filename }) {
        if (!filename.endsWith("/browser.html")) return html;
        return html.replaceAll(
          '<link rel="stylesheet"',
          '<link rel="stylesheet" media="not all" fetchpriority="high"',
        );
      },
    },
  };
}

/** Share Pond's build boundary while emitting only the browser entrypoint. */
const shared = defineConfig({
  ...renderer,
  plugins: [...(renderer.plugins ?? []), browserPwa(), browserFirstOutline()],
  base: "/",
  build: {
    ...renderer.build,
    outDir: resolve(import.meta.dirname, "out/browser"),
    emptyOutDir: true,
    rollupOptions: {
      ...renderer.build?.rollupOptions,
      input: { browser, ...others },
    },
  },
});

/** Pond's own start group begins at index.html, so here it matches nothing and startup becomes hundreds of requests. */
export default mergeConfig(shared, {
  build: {
    rollupOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: startChunks("browser-start", {
                start: browser,
                alsoAtStart:
                  /(?:\/src\/main\.tsx$|routes\/_library(?:\/_grid(?:\/index)?)?\.tsx\?)/,
                others: Object.values(others),
              }),
              priority: 2,
            },
          ],
        },
      },
    },
  },
});
