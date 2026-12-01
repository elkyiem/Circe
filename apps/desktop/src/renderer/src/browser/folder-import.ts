import { mapConcurrent } from "@shared/map-concurrent";
import { WebRelativePathSchema } from "@shared/web-files-contracts";
import type { WebValue } from "@shared/web-serialization";
import type { z } from "zod";

/** The query params a renderer call passes, still unparsed JSON. */
export type FolderImportParams = Record<
  string,
  z.infer<ReturnType<typeof z.json>>
>;

interface FolderSelection {
  files: Array<File>;
  tokens: Set<string>;
  uploads: Map<File, Promise<string>>;
  disposed: boolean;
  running: boolean;
}

export interface FolderImportDevice {
  pick(): Promise<Array<File>>;
  upload(file: File): Promise<string>;
  remove(token: string, keepalive?: boolean): Promise<void>;
  request(path: string, body: string): Promise<WebValue>;
}

/** What a folder import sends: one upload token per kept file, keyed by its path in the chosen folder. */
export type UploadedFolder = Array<{ token: string; path: string }>;

/**
 * Turns a folder chosen on the visiting device into uploads the host can assemble.
 * @remarks Uploads stay on the host only for the run; a page that closes removes them.
 */
export function createBrowserFolderImport<Params extends { path: string }>(
  device: FolderImportDevice,
  spec: {
    /** Names the selection handle, such as `iris-eagle`. */
    scheme: string;
    /** The folder the person chose, such as "Eagle Library". */
    label: string;
    maxFiles: number;
    /** Leaves out files the host import never reads. */
    keep?: (file: File) => boolean;
    parse: (raw: FolderImportParams) => Params;
    send: (
      files: UploadedFolder,
      params: Params,
    ) => {
      name: string;
      params: WebValue;
    };
    uploaded?: (params: Params, completed: number, total: number) => void;
    /** A dry run keeps its uploads for the import that follows. */
    retain?: (params: Params) => boolean;
  },
) {
  const selections = new Map<string, FolderSelection>();
  let listening = false;
  let generation = 0;
  async function cleanup(selection: FolderSelection, keepalive = false) {
    selection.disposed = true;
    await Promise.allSettled(
      [...selection.tokens].map((token) => device.remove(token, keepalive)),
    );
    selection.tokens.clear();
  }
  function listen() {
    if (listening) return;
    listening = true;
    window.addEventListener("pagehide", () => {
      generation++;
      for (const selection of selections.values())
        void cleanup(selection, true);
      selections.clear();
    });
  }
  return {
    async pick() {
      listen();
      const picking = generation;
      const picked = await device.pick();
      if (!picked.length || picking !== generation)
        return { ok: false, reason: "cancelled" };
      const files = spec.keep ? picked.filter(spec.keep) : picked;
      if (!files.length) throw new Error(`Choose your ${spec.label} folder.`);
      if (files.length > spec.maxFiles)
        throw new Error(
          `Choose a ${spec.label} with at most ${spec.maxFiles.toLocaleString("en-US")} files per import.`,
        );
      for (const file of files)
        WebRelativePathSchema.parse(file.webkitRelativePath);
      const path = `${spec.scheme}:${crypto.randomUUID()}`;
      selections.set(path, {
        files,
        tokens: new Set(),
        uploads: new Map(),
        disposed: false,
        running: false,
      });
      return { ok: true, path };
    },
    async import(raw: FolderImportParams) {
      const params = spec.parse(raw);
      const selection = selections.get(params.path);
      if (!selection)
        throw new Error(
          `Choose the ${spec.label} folder again on this device.`,
        );
      if (selection.running || selection.disposed)
        throw new Error(
          `This ${spec.label} import is already running or has ended.`,
        );
      selection.running = true;
      let retain = false;
      let completed = 0;
      spec.uploaded?.(params, completed, selection.files.length);
      try {
        const files = await mapConcurrent(selection.files, 4, async (file) => {
          let upload = selection.uploads.get(file);
          if (!upload) {
            upload = device.upload(file);
            selection.uploads.set(file, upload);
          }
          const token = await upload;
          if (selection.disposed) {
            await device.remove(token, true);
            throw new Error(
              `The ${spec.label} import was interrupted. Choose the folder again.`,
            );
          }
          selection.tokens.add(token);
          completed++;
          spec.uploaded?.(params, completed, selection.files.length);
          return { token, path: file.webkitRelativePath };
        });
        const result = await device.request(
          "files",
          JSON.stringify(spec.send(files, params)),
        );
        retain = spec.retain?.(params) === true;
        return result;
      } finally {
        selection.running = false;
        if (!retain) {
          await cleanup(selection);
          selections.delete(params.path);
        }
      }
    },
  };
}
