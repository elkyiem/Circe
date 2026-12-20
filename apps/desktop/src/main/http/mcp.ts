import { createMcpHandler } from "@modelcontextprotocol/server";
import log from "electron-log/main.js";
import { Hono } from "hono";
import { createPondServer, loadPondSkills } from "../core/agent/mcp/server";

/**
 * Pond's MCP server over Streamable HTTP, for hosts that reach servers by URL
 * and can't start `Pond --mcp`, such as Executor. Each request gets its own
 * server, as each `Pond --mcp` host does, and nothing is kept between requests.
 * It runs in the app, so memory writes reach the app's single writer.
 */
export function mcpRoutes(version: string): Hono {
  const skills = loadPondSkills().catch((cause: unknown) => {
    log.error(
      "[pond http] MCP skill catalog failed; serving without it",
      cause,
    );
    return undefined;
  });
  const handler = createMcpHandler(
    async () => createPondServer(version, await skills),
    { onerror: (error) => log.warn("[pond http] MCP request failed", error) },
  );
  const routes = new Hono();
  routes.all("/", (c) => handler.fetch(c.req.raw));
  return routes;
}
