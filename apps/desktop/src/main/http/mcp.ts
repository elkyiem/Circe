import { createMcpHandler } from "@modelcontextprotocol/server";
import log from "electron-log/main.js";
import { Hono } from "hono";
import { createPondServer, loadPondSkills } from "../core/agent/mcp/server";
import { inShownLibrary } from "../core/open-library";

/**
 * Pond's MCP server over Streamable HTTP, for hosts that reach servers by URL
 * and can't start `Pond --mcp`, such as Executor. Each request gets its own
 * server, as each `Pond --mcp` host does, and nothing is kept between requests,
 * so a host names itself on every request with `X-Circe-Client`; memory it
 * writes is recorded as `mcp:<that name>`. It runs in the app, so memory
 * writes reach the app's single writer.
 */
const CLIENT_HEADER = "x-circe-client";

export function mcpRoutes(version: string): Hono {
  const skills = loadPondSkills().catch((cause: unknown) => {
    log.error(
      "[pond http] MCP skill catalog failed; serving without it",
      cause,
    );
    return undefined;
  });
  const handler = createMcpHandler(
    async ({ requestInfo }) =>
      createPondServer(
        version,
        await skills,
        undefined,
        requestInfo?.headers.get(CLIENT_HEADER) ?? undefined,
      ),
    { onerror: (error) => log.warn("[pond http] MCP request failed", error) },
  );
  const routes = new Hono();
  routes.all("/", (c) => inShownLibrary(async () => handler.fetch(c.req.raw)));
  return routes;
}
