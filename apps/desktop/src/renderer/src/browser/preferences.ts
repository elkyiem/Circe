import { PrefsSchema, WindowPrefsSchema } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { hasCustomOrder } from "@shared/custom-order";
import { z } from "zod";

const DEVICE_SECTIONS = new Set([
  "preferences",
  "viewer",
  "sidebar",
  "folderViews",
  "savedViewViews",
  "tagPicker",
  "allTags",
  "sourcesView",
  "saveRecents",
  "search",
  "shortcuts",
]);
const Patch = z.record(z.string(), z.record(z.string(), z.json()));
const DeviceWindow = WindowPrefsSchema.pick({
  interfaceZoom: true,
  textSize: true,
}).partial();
const DEVICE_WINDOW_KEYS = new Set(Object.keys(DeviceWindow.shape));

type FolderViews = Prefs["folderViews"];

/** A Folder's Custom Order belongs to the Library, so every device shows the host's. Its other view settings stay local. */
function withHostOrder(device: FolderViews, host: FolderViews): FolderViews {
  const views = Object.entries(device).map(
    ([id, { positions: _positions, manualOrder: _order, ...view }]) => {
      const { positions, manualOrder = [] } = host[id] ?? {};
      return [
        id,
        { ...view, manualOrder, ...(positions && { positions }) },
      ] as const;
    },
  );
  return { ...host, ...Object.fromEntries(views) };
}

/** Views are patched one entry and only the changed fields at a time, as the host merges them. */
const ENTRY_SECTIONS = new Set(["folderViews", "savedViewViews"]);
const Entries = z.record(z.string(), z.record(z.string(), z.json()));

function mergeSection(
  section: string,
  current: z.infer<typeof Patch>[string],
  patch: z.infer<typeof Patch>[string],
) {
  if (!ENTRY_SECTIONS.has(section)) return { ...current, ...patch };
  const base = Entries.parse(current);
  return {
    ...base,
    ...Object.fromEntries(
      Object.entries(Entries.parse(patch)).map(([id, fields]) => [
        id,
        { ...base[id], ...fields },
      ]),
    ),
  };
}

/** Device presentation overrides never replace host provider, storage, or processing settings. */
export function createBrowserPreferences(input: {
  platform: string;
  initial: Prefs;
  readDevice(): string | null;
  writeDevice(value: string): void;
  saveHost(patch: z.infer<typeof Patch>): Promise<Prefs>;
}) {
  let host = input.initial;
  const listeners = new Set<(prefs: Prefs) => void>();
  const readStored = () =>
    z
      .record(z.string(), z.json())
      .parse(JSON.parse(input.readDevice() ?? "{}"));
  const readDeviceWindow = () => DeviceWindow.parse(readStored().window ?? {});
  const read = () => {
    const stored = readStored();
    const resolved = PrefsSchema.parse({
      ...host,
      ...Object.fromEntries(
        Object.entries(stored).filter(([section]) =>
          DEVICE_SECTIONS.has(section),
        ),
      ),
      window: { ...host.window, ...DeviceWindow.parse(stored.window ?? {}) },
      setup: { version: 1 },
    });
    /**
     * Older device snapshots copied the Mac's scroll default into Windows too.
     * Upgrade it once; subsequent explicit Image Scrolling choices remain local.
     */
    if (
      input.platform.toLowerCase().includes("win") &&
      stored.mouseControlsVersion !== 1 &&
      resolved.viewer.wheelBehavior === "scroll"
    )
      resolved.viewer.wheelBehavior = "zoom";
    resolved.folderViews = withHostOrder(
      resolved.folderViews,
      host.folderViews,
    );
    return resolved;
  };
  const publish = () => {
    const resolved = read();
    for (const listener of listeners) listener(resolved);
    return resolved;
  };
  return {
    read,
    subscribe(listener: (prefs: Prefs) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    receiveHost(prefs: Prefs) {
      host = prefs;
      publish();
    },
    async write(raw: z.infer<typeof Patch>) {
      const patch = Patch.parse(raw);
      const devicePatch = Object.fromEntries(
        Object.entries(patch).filter(([section]) =>
          DEVICE_SECTIONS.has(section),
        ),
      );
      const deviceWindow = Object.entries(patch.window ?? {}).filter(([key]) =>
        DEVICE_WINDOW_KEYS.has(key),
      );
      if (deviceWindow.length)
        devicePatch.window = Object.fromEntries(deviceWindow);
      const hostPatch = Object.fromEntries(
        Object.entries(patch).flatMap(([section, value]) => {
          if (DEVICE_SECTIONS.has(section)) return [];
          const resolved =
            section === "window"
              ? Object.fromEntries(
                  Object.entries(value).filter(
                    ([key]) => !DEVICE_WINDOW_KEYS.has(key),
                  ),
                )
              : value;
          return Object.keys(resolved).length ? [[section, resolved]] : [];
        }),
      );
      const merge = (current: Prefs) =>
        PrefsSchema.parse(
          Object.fromEntries(
            Object.entries(Patch.parse(current)).map(([section, value]) => [
              section,
              mergeSection(section, value, devicePatch[section] ?? {}),
            ]),
          ),
        );
      /** Turning on Custom Order hands the host the order to start from; later moves are made there. */
      const views = merge(read()).folderViews;
      const started = Object.keys(patch.folderViews ?? {}).filter(
        (id) =>
          hasCustomOrder(views[id]) && !hasCustomOrder(host.folderViews[id]),
      );
      if (started.length)
        hostPatch.folderViews = Entries.parse(
          Object.fromEntries(started.map((id) => [id, views[id]])),
        );
      if (Object.keys(hostPatch).length) host = await input.saveHost(hostPatch);
      const next = merge(read());
      /** Text size follows the host until this device picks its own. */
      const stored = readDeviceWindow();
      input.writeDevice(
        JSON.stringify(
          Object.fromEntries([
            ["mouseControlsVersion", 1],
            ...Object.entries(next).filter(([section]) =>
              DEVICE_SECTIONS.has(section),
            ),
            [
              "window",
              {
                ...stored,
                ...devicePatch.window,
                interfaceZoom: next.window.interfaceZoom,
              },
            ],
          ]),
        ),
      );
      return publish();
    },
  };
}
