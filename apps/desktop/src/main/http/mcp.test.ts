import type { JSONRPCRequest } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { mcpRoutes } from "./mcp";

const ResultSchema = z.object({ result: z.record(z.string(), z.unknown()) });

/** Posts one JSON-RPC request the way Executor does, with no session between requests. */
async function post(method: string, params: JSONRPCRequest["params"] = {}) {
  const response = await mcpRoutes("0.0.0").request("/", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(response.status).toBe(200);
  const text = await response.text();
  const body = text.startsWith("{")
    ? text
    : (text.split("\n").find((line) => line.startsWith("data:")) ?? "").slice(
        5,
      );
  return ResultSchema.parse(JSON.parse(body)).result;
}

describe("MCP over HTTP", () => {
  it("initializes and lists Pond's tools on separate requests", async () => {
    const init = await post("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    });
    expect(init["serverInfo"]).toMatchObject({ name: "pond" });
    const tools = z
      .object({ tools: z.array(z.object({ name: z.string() })) })
      .parse(await post("tools/list"));
    expect(tools.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(["search_library", "recall", "read_memory"]),
    );
  });
});
