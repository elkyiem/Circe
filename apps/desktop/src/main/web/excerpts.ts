import { z } from "zod";
import { base64ToBytes } from "../../shared/web-serialization";

const Picture = z.looseObject({
  kind: z.literal("pdf-region"),
  png: z.base64().max(34 * 1024 * 1024),
});

/** A PDF region's picture crosses JSON as base64. The Excerpt query checks everything else. */
export function webExcerptMedia(
  params: Record<string, z.infer<ReturnType<typeof z.json>>> | undefined,
) {
  const region = Picture.safeParse(params);
  return region.success
    ? { ...params, png: base64ToBytes(region.data.png) }
    : params;
}
