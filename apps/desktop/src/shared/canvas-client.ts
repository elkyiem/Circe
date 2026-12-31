import { z } from "zod";
import {
  canvasContentKey,
  CanvasContentSchema,
  CanvasContentVersionSchema,
  CanvasIdSchema,
  CanvasSnapshotSchema,
  CanvasWriteResultSchema,
} from "./canvas-contracts";

export const CanvasClientParamsSchema = z.object({
  id: CanvasIdSchema.optional(),
  name: z.string().optional(),
  saveIds: z.array(z.string()).optional(),
  excerptIds: z.array(z.string()).optional(),
  content: CanvasContentSchema.optional(),
  expectedContent: CanvasContentVersionSchema.optional(),
});
export type CanvasClientParams = z.infer<typeof CanvasClientParamsSchema>;
const WriteInput = z.object({
  id: CanvasIdSchema,
  content: CanvasContentSchema,
  expectedContent: CanvasContentVersionSchema.optional(),
});

const handles = (name: string) =>
  [
    "canvases.get",
    "canvases.create",
    "canvases.addSaves",
    "canvases.addExcerpts",
    "canvases.update",
  ].includes(name);

/** Both UI transports save against the last host acknowledgement, never an optimistic draft. */
export function createCanvasClient<Result>(
  request: (name: string, params: CanvasClientParams) => Promise<Result>,
) {
  const versions = new Map<string, string>();
  /** Boards sent without an answer. The host may have saved any of them, even after a later read. */
  const unanswered = new Map<string, Set<string>>();
  const pending = new Map<string, Promise<Result>>();
  async function perform(name: string, params: CanvasClientParams) {
    if (name === "canvases.update") {
      const input = WriteInput.parse(params);
      const sent = unanswered.get(input.id) ?? new Set<string>();
      if (sent.size) {
        const stored = CanvasSnapshotSchema.nullable().parse(
          await request("canvases.get", { id: input.id }),
        );
        if (stored && sent.has(canvasContentKey(stored)))
          versions.set(input.id, stored.contentVersion);
      }
      const expectedContent = input.expectedContent ?? versions.get(input.id);
      if (!expectedContent)
        throw new Error("Reload this Canvas before editing.");
      unanswered.set(input.id, sent.add(canvasContentKey(input.content)));
      const result = await request(name, { ...input, expectedContent });
      versions.set(
        input.id,
        CanvasWriteResultSchema.parse(result).contentVersion,
      );
      unanswered.delete(input.id);
      return result;
    }
    const result = await request(name, params);
    if (result === null) {
      if (params.id) versions.delete(params.id);
    } else {
      const canvas = CanvasSnapshotSchema.parse(result);
      versions.set(canvas.id, canvas.contentVersion);
      unanswered.delete(canvas.id);
    }
    return result;
  }

  return {
    handles,
    async query(name: string, raw: CanvasClientParams): Promise<Result> {
      if (!handles(name)) throw new Error("Unknown Canvas operation.");
      const params = CanvasClientParamsSchema.parse(raw);
      if (name === "canvases.create") return perform(name, params);
      const id = CanvasIdSchema.parse(params.id);
      const previous = pending.get(id) ?? Promise.resolve();
      const next = previous.catch(() => {}).then(() => perform(name, params));
      pending.set(id, next);
      try {
        return await next;
      } finally {
        if (pending.get(id) === next) pending.delete(id);
      }
    },
  };
}
