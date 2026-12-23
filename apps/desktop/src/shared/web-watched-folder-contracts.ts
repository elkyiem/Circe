import { z } from "zod";
import { HostLocationHandleSchema } from "./web-host-locations";

const FolderId = z.string().min(1).max(200);

export const WebWatchedFolderRequestSchema = z.discriminatedUnion("name", [
  z.strictObject({
    name: z.literal("autoImport.pickFolder"),
    params: z.strictObject({
      folder: HostLocationHandleSchema,
      /** The watched folder to point somewhere else, or none to add one. */
      id: FolderId.optional(),
    }),
  }),
  z.strictObject({
    name: z.literal("autoImport.set"),
    params: z.strictObject({
      id: FolderId,
      enabled: z.boolean().optional(),
      mode: z.enum(["copy", "move"]).optional(),
      label: z.string().max(80).nullable().optional(),
    }),
  }),
  z.strictObject({
    name: z.literal("autoImport.remove"),
    params: z.strictObject({ id: FolderId }),
  }),
  z.strictObject({
    name: z.literal("autoImport.reveal"),
    params: z.strictObject({ id: FolderId }),
  }),
]);
export type WebWatchedFolderRequest = z.infer<
  typeof WebWatchedFolderRequestSchema
>;
