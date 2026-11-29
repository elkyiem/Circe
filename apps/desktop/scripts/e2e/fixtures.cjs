/** Fixtures shared by scenarios that run on both the desktop preload and the browser adapter. */
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const nodePath = require("node:path");

const byCodeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A distinct solid color per call keeps content-hash duplicate review from pairing unrelated fixtures. */
function colorFor(seed) {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return `#${(hash & 0xff_ff_ff).toString(16).padStart(6, "0")}`;
}

/** Renders a PNG in the page, then hands it to the transport the way a picked file arrives. */
async function pngBytes(run, seed) {
  return run(
    `(() => { const canvas = document.createElement('canvas'); canvas.width = 96; canvas.height = 64; const context = canvas.getContext('2d'); context.fillStyle = ${JSON.stringify(colorFor(seed))}; context.fillRect(0, 0, 96, 64); context.fillStyle = '#ffffff'; context.fillRect(8, 8, 24, 24); return canvas.toDataURL('image/png').split(',')[1]; })()`,
  );
}

/** Desktop imports a host path; the browser registers a device File and uploads it on import. */
async function deviceImage({ run, mode }, name, base64) {
  if (mode === "web")
    return run(
      `(() => { const binary = atob(${JSON.stringify(base64)}); const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0)); return window.pond.pathForFile(new File([bytes], ${JSON.stringify(name)}, { type: 'image/png' })); })()`,
    );
  const path = nodePath.join(
    mkdtempSync(nodePath.join(tmpdir(), "circe-e2e-image-")),
    name,
  );
  writeFileSync(path, Buffer.from(base64, "base64"));
  return path;
}

async function folderIdsOf(query, saveId) {
  const memberships = await query("folders.memberships");
  return memberships
    .filter((row) => row.saveId === saveId)
    .map((row) => row.folderId)
    .sort();
}

async function purge(query, ids) {
  const owned = ids.filter(Boolean);
  if (owned.length)
    await query("saves.bulkEdit", {
      ids: owned,
      operation: { kind: "purge" },
    });
}

/** Snapshots and restores the system clipboard around a scenario that has to write it. */
async function borrowClipboard() {
  const { ClipboardItem, clipboard } = require("electron");
  /** Electron refuses to re-write items read from the clipboard, so keep their data instead. */
  const saved = [];
  for (const item of await clipboard.read().catch(() => [])) {
    const data = {};
    for (const type of item.types) data[type] = await item.getType(type);
    saved.push(data);
  }
  return {
    async writePng(base64) {
      await clipboard.write([
        new ClipboardItem({
          "image/png": new Blob([Buffer.from(base64, "base64")], {
            type: "image/png",
          }),
        }),
      ]);
    },
    /** Both surfaces share the host's system clipboard in this harness. */
    async readText() {
      return String(await clipboard.readText());
    },
    async restore() {
      if (saved.length)
        await clipboard.write(saved.map((data) => new ClipboardItem(data)));
      else clipboard.clear();
    },
  };
}

module.exports = {
  byCodeUnit,
  pngBytes,
  deviceImage,
  folderIdsOf,
  purge,
  borrowClipboard,
};
