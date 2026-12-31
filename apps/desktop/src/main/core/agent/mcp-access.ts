import { libraryAccess } from "../../../shared/mcp-access";
import { libraryId } from "../../paths";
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
    const { agent } = await getPrefs();
    return group === "open"
      ? agent.mcpOpen
      : libraryAccess(agent, libraryId())[group];
  } catch {
    return false;
  }
}
