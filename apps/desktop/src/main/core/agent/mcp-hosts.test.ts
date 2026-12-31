import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  hostSetupCommands,
  isMcpInstallHost,
  MCP_HOST_CATALOG,
  mcpHostConfigPath,
  pondLaunchLine,
} from "../../../shared/mcp-hosts";
import {
  configListsPond,
  mcpDeeplinkUrl,
  mcpInstallUrl,
  mcpLaunchDescriptor,
  pondMcpLaunch,
  pondMcpSnippet,
} from "./mcp-hosts";

describe("mcp hosts", () => {
  it("builds Claude Code setup commands from the Pond launch", () => {
    const commands = hostSetupCommands(
      "claude-code",
      "/Applications/Pond.app/Contents/MacOS/Pond",
      ["--mcp"],
    );
    expect(commands[0]?.value).toBe(
      "claude mcp add --scope user pond -- /Applications/Pond.app/Contents/MacOS/Pond --mcp",
    );
    expect(commands[1]?.value).toBe("claude mcp get pond");
  });

  it("builds Grok Build setup commands from the Pond launch", () => {
    const commands = hostSetupCommands(
      "grok-build",
      "/Applications/Pond.app/Contents/Resources/pond-mcp",
      [],
    );
    expect(commands[0]?.value).toBe(
      "grok mcp add --scope user pond -- /Applications/Pond.app/Contents/Resources/pond-mcp",
    );
    expect(commands[1]?.value).toBe("grok mcp list");
    expect(
      MCP_HOST_CATALOG.find((host) => host.id === "grok-build")?.configPath,
    ).toBe("~/.grok/config.toml");
  });

  it("quotes launch paths that contain spaces", () => {
    expect(
      pondLaunchLine("/Users/Raphael Salaja/Pond.app/Contents/MacOS/Pond", [
        "--mcp",
      ]),
    ).toBe('"/Users/Raphael Salaja/Pond.app/Contents/MacOS/Pond" --mcp');
  });

  it("shows Windows MCP config paths for desktop clients", () => {
    const claude = MCP_HOST_CATALOG.find(
      (host) => host.id === "claude-desktop",
    );
    const vscode = MCP_HOST_CATALOG.find((host) => host.id === "vscode");
    if (!claude || !vscode) throw new Error("Missing MCP host fixture");
    expect(mcpHostConfigPath(claude, "Win32")).toBe(
      String.raw`%APPDATA%\Claude\claude_desktop_config.json`,
    );
    expect(mcpHostConfigPath(vscode, "Win32")).toBe(
      String.raw`%APPDATA%\Code\User\mcp.json`,
    );
  });

  it("builds a Cursor install URL from the Pond command", () => {
    const url = mcpInstallUrl("cursor", "/bin/pond", ["--mcp"]);
    expect(url).toContain("name=pond");
    expect(mcpInstallUrl("claude-code", "/bin/pond", ["--mcp"])).toBeNull();
  });

  it("starts the macOS launcher when the app ships one", () => {
    const resources = "/Applications/Pond.app/Contents/Resources";
    expect(pondMcpLaunch("darwin", resources, () => true)).toEqual({
      command: join(resources, "pond-mcp"),
      args: [],
    });
  });

  it("starts the app binary in MCP mode without the launcher", () => {
    const resources = "/Applications/Pond.app/Contents/Resources";
    expect(pondMcpLaunch("darwin", resources, () => false)).toEqual({
      command: process.execPath,
      args: ["--mcp"],
    });
    expect(pondMcpLaunch("win32", resources, () => true).args).toEqual([
      "--mcp",
    ]);
  });

  it("serializes the Pond stdio snippet", () => {
    expect(
      pondMcpSnippet({ command: "/bin/pond", args: ["--mcp"] }).json,
    ).toContain("--mcp");
  });

  it("builds an OpenCode setup command from the launch", () => {
    const commands = hostSetupCommands(
      "opencode",
      "/Applications/Pond.app/Contents/MacOS/Pond",
      ["--mcp"],
    );
    expect(commands[0]?.value).toBe(
      "opencode mcp add pond -- /Applications/Pond.app/Contents/MacOS/Pond --mcp",
    );
    expect(commands[1]?.value).toBe("opencode mcp list");
  });

  it("serializes the OpenCode snippet with the launch inside the command array", () => {
    const snippet = pondMcpSnippet(
      { command: "/bin/pond", args: ["--mcp"] },
      "opencode",
    );
    expect(JSON.parse(snippet.json)).toEqual({
      mcp: {
        servers: { pond: { type: "local", command: ["/bin/pond", "--mcp"] } },
      },
    });
  });

  it("finds Pond in a client config by name or launch path", () => {
    expect(
      configListsPond(
        pondMcpSnippet({ command: "/bin/pond", args: ["--mcp"] }).json,
      ),
    ).toBe(true);
    expect(
      configListsPond(
        JSON.stringify({
          mcpServers: {
            library: {
              command: "/Applications/Pond.app/Contents/MacOS/Pond",
            },
          },
        }),
      ),
    ).toBe(true);
    expect(
      configListsPond(JSON.stringify({ mcpServers: { linear: {} } })),
    ).toBe(false);
    expect(configListsPond("")).toBe(false);
  });

  it("installs Claude Desktop in one click", () => {
    expect(isMcpInstallHost("claude-desktop")).toBe(true);
    expect(isMcpInstallHost("cursor")).toBe(true);
    expect(isMcpInstallHost("codex")).toBe(false);
  });
});

it("uses the resident unpackaged Mac app, sandbox and keychain mode for snippets and install links", () => {
  const launch = mcpLaunchDescriptor({
    executable: "/Applications/Electron.app/Contents/MacOS/Electron",
    appPath: "/Fixture/Circé/apps/desktop",
    packaged: false,
    platform: "darwin",
    sandbox: "/Fixture/profile with spaces",
    mockKeychain: true,
  });
  expect(launch).toEqual({
    command: "/usr/bin/env",
    args: [
      "-u",
      "ELECTRON_RUN_AS_NODE",
      "POND_SANDBOX=/Fixture/profile with spaces",
      "CIRCE_WEB=1",
      "/Applications/Electron.app/Contents/MacOS/Electron",
      "/Fixture/Circé/apps/desktop",
      "--mcp",
      "--use-mock-keychain",
    ],
  });
  const snippet = pondMcpSnippet(launch);
  const url = new URL(mcpDeeplinkUrl("cursor", launch) ?? "");
  expect(
    JSON.parse(
      Buffer.from(url.searchParams.get("config") ?? "", "base64").toString(),
    ),
  ).toEqual({ command: snippet.command, args: snippet.args });
  expect(snippet.json).not.toContain("token");
});
it("keeps a packaged native launch free of unpackaged app paths and sandbox mode", () => {
  expect(
    mcpLaunchDescriptor({
      executable: String.raw`C:\Pond\Pond.exe`,
      appPath: "ignored",
      packaged: true,
      platform: "win32",
      mockKeychain: false,
    }),
  ).toEqual({ command: String.raw`C:\Pond\Pond.exe`, args: ["--mcp"] });
});
