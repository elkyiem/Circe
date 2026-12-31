import { randomUUID } from "node:crypto";
import {
  lstatSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { errnoCode } from "../../lib/errno";
import { renameSyncWithRetry } from "../../lib/rename-retry";

const MetadataSchema = z.object({ id: z.string().min(1) }).catchall(z.json());

/** Circé: a restored snapshot is a Library of its own; it must not reuse its source's index or browser sessions. */
export function forkLibraryId(root: string): string {
  const file = join(root, "metadata.json");
  const metadata = MetadataSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const id = randomUUID().replaceAll("-", "");
  const temporary = join(root, `.metadata-${id}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify({ ...metadata, id }, null, 2), {
      flag: "wx",
    });
    renameSyncWithRetry(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
  return id;
}

/**
 * Circé: a snapshot leaves out the index, which says whether a journalled edit was
 * committed. Replaying a copied journal could undo one that was.
 */
export function refuseUnfinishedEdits(root: string): void {
  const journals = join(root, ".transactions");
  try {
    if (lstatSync(journals).isDirectory() && readdirSync(journals).length === 0)
      return;
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return;
    throw error;
  }
  throw new Error(
    "This Library has unfinished transaction recovery. Reopen the original Library to finish recovery before creating or restoring a backup.",
  );
}
