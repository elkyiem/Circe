import type { Prefs } from "@pond/schema";
import { getPrefs } from "../prefs";

export type McpAccessGroup = "search" | "open" | "export" | "remember" | "edit";

export const MCP_ACCESS_OFF = {
  search:
    "Search Saves is off. Turn it on in Pond Settings, Model Context Protocol.",
  open: "Open in Pond is off. Turn it on in Pond Settings, Model Context Protocol.",
  export:
    "Export Files is off. Turn it on in Pond Settings, Model Context Protocol.",
  remember:
    "Write Memory is off. Ask the person to turn it on in Pond Settings, Model Context Protocol.",
  edit: "Edit Library is off. Ask the person to turn it on in Pond Settings, Model Context Protocol.",
} satisfies Record<McpAccessGroup, string>;

export function mcpAccessAllowed(prefs: Prefs, group: McpAccessGroup): boolean {
  if (group === "search") return prefs.agent.mcpSearch;
  if (group === "open") return prefs.agent.mcpOpen;
  if (group === "remember") return prefs.agent.mcpRemember;
  if (group === "edit") return prefs.agent.mcpEdit;
  return prefs.agent.mcpExport;
}

/** `mcp:<client>`, from the name a host gave when it connected. */
export function mcpActor(clientName: string | undefined): string {
  const slug = (clientName ?? "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9._-]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, 48);
  return `mcp:${slug || "unknown"}`;
}

/**
 * Circé: whether the person named this agent in Trusted Agents. A trusted
 * agent writes context and rules as the person's own agent does. The name is
 * what the host declares, so it is only as private as the Local API Token.
 */
export async function mcpClientTrusted(actor: string): Promise<boolean> {
  try {
    const { mcpTrustedClients } = (await getPrefs()).agent;
    return mcpTrustedClients.some((name) => mcpActor(name) === actor);
  } catch {
    return false;
  }
}

export async function mcpToolAllowed(group: McpAccessGroup): Promise<boolean> {
  try {
    return mcpAccessAllowed(await getPrefs(), group);
  } catch {
    /** Unreadable settings keep reads working, but never let an agent write memory or edit the Library. */
    return group !== "remember" && group !== "edit";
  }
}
