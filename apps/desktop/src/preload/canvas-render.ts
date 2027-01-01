import type { Prefs } from "@pond/schema";
import { contextBridge, ipcRenderer } from "electron";
import type { QueryClient } from "../shared/query-contracts";
import type {
  CanvasRenderImageSchema,
  WebCanvasRenderInput,
} from "../shared/web-canvas-contracts";

/** Sandboxed preloads cannot load sibling chunks; these deliberately match the shared contract. */
const channels = {
  ready: "iris:canvas-render-ready",
  query: "iris:canvas-render-query",
  libraryId: "iris:canvas-render-library-id",
  finish: "iris:canvas-render-finish",
};
const invoke: QueryClient = (name, ...args) =>
  ipcRenderer.invoke(channels.query, name, args[0]);

const nextFrame = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => resolve());
  });

function isWaiting(image: HTMLImageElement) {
  const box = image.getBoundingClientRect();
  const onScreen =
    box.right > 0 &&
    box.bottom > 0 &&
    box.left < window.innerWidth &&
    box.top < window.innerHeight;
  const covered = image.naturalWidth > 0 && image.dataset.loaded === "false";
  return onScreen && (!image.complete || covered);
}

/** A decoded picture stays under its placeholder until the page repaints, and the board captures without waiting for that. */
async function picturesShown() {
  while ([...document.images].some(isWaiting)) await nextFrame();
  await Promise.all(
    [...document.images].flatMap((image) =>
      image.complete ? [image.decode().catch(() => undefined)] : [],
    ),
  );
  await nextFrame();
  await nextFrame();
}

const query: QueryClient = async (name, ...args) => {
  if (name === "canvases.capture") await picturesShown();
  return invoke(name, ...args);
};
contextBridge.exposeInMainWorld("pond", {
  query,
  libraryId(): string {
    const value: unknown = ipcRenderer.sendSync(channels.libraryId);
    return String(value);
  },
  onPrefsChanged: (_listener: (prefs: Prefs) => void) => () => {},
});
const api = {
  ready: (): Promise<WebCanvasRenderInput> =>
    ipcRenderer.invoke(channels.ready),
  finish: (
    result:
      | { image: ReturnType<typeof CanvasRenderImageSchema.parse> }
      | { error: string },
  ): Promise<void> => ipcRenderer.invoke(channels.finish, result),
};
contextBridge.exposeInMainWorld("pondCanvasRender", api);
export type PondCanvasRenderApi = typeof api;
