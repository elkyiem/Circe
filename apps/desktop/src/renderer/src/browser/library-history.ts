import { z } from "zod";

const LegacyScope = z.object({
  folder: z.string().min(1).max(200).optional(),
  tag: z.string().trim().min(1).max(100).optional(),
  scope: z
    .enum(["random", "uncategorized", "inbox", "inbox-snoozed"])
    .optional(),
  post: z.string().min(1).max(500).optional(),
});
const LEGACY_KEYS = ["folder", "tag", "scope", "post", "postTitle"] as const;
const SCOPE_PATHS = {
  random: "/random",
  uncategorized: "/uncategorized",
  inbox: "/inbox",
  "inbox-snoozed": "/inbox/snoozed",
} as const;

/**
 * Circé browsers once kept the Library view in `?folder=`, `?tag=`, `?scope=` and `?post=`.
 * Every view now has its own route, so a saved bookmark or stored path moves to that route
 * instead of silently opening All. Returns null when the URL is already current.
 */
export function legacyLibraryHref(location: {
  pathname: string;
  search: string;
  hash: string;
}): string | null {
  const save = /^\/save\/[^/]+\/?$/.test(location.pathname);
  if (location.pathname !== "/" && !save) return null;
  const search = new URLSearchParams(location.search);
  if (!LEGACY_KEYS.some((key) => search.has(key))) return null;
  const parsed = LegacyScope.safeParse(
    Object.fromEntries(
      LEGACY_KEYS.flatMap((key) => {
        const value = search.get(key);
        return value === null ? [] : [[key, value]];
      }),
    ),
  );
  for (const key of LEGACY_KEYS) search.delete(key);
  const rest = search.size ? `?${search}` : "";
  if (save) return `${location.pathname}${rest}${location.hash}`;
  const { folder, tag, scope, post } = parsed.success ? parsed.data : {};
  const path = folder
    ? `/folders/${encodeURIComponent(folder)}`
    : tag
      ? `/tags/${encodeURIComponent(tag)}`
      : post
        ? `/split-posts/${encodeURIComponent(post)}`
        : scope
          ? SCOPE_PATHS[scope]
          : "/";
  return `${path}${rest}${location.hash}`;
}
