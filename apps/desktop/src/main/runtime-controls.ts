import type { Prefs } from "@pond/schema/db";
import { z } from "zod";
import { DEFAULT_INGEST_PORT } from "../shared/constants";
import { outsideLibrary } from "./database/guest";

interface RuntimeServer {
  port: number;
  host: string;
  close(): Promise<void>;
}

interface RuntimeDependencies {
  httpPolicy?: { enabled: boolean; port?: number };
  getPrefs(): Promise<Prefs>;
  invalidatePrefs(): void;
  startHttpServer(
    port: number,
    bind: Prefs["api"]["bindAddress"],
  ): Promise<RuntimeServer>;
  setTrayVisible(visible: boolean): Promise<void>;
  refreshTray(): void;
  isPackaged: boolean;
  setLoginItemSettings(settings: { openAtLogin: boolean }): Promise<void>;
  setCloseToTray(enabled: boolean): void;
  applyAppIcon(windowPrefs: Prefs["window"]): Promise<void>;
  warn(message: string, error: Error): void;
}

/** A sandbox has no native listener unless its resident web launcher opts in. */
export function localApiLaunchPolicy(env: NodeJS.ProcessEnv) {
  if (!env.POND_SANDBOX) return { enabled: true };
  if (env.CIRCE_WEB !== "1" || !env.CIRCE_LOCAL_API_PORT)
    return { enabled: false };
  const port = Number(env.CIRCE_LOCAL_API_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65_535)
    throw new Error("CIRCE_LOCAL_API_PORT must be a port from 1024 to 65535.");
  return { enabled: true, port };
}

const ListenErrorSchema = z.object({ code: z.string() });

/** Says why the port refused, in words Settings can show. */
function listenFailure(code: string | undefined, port: number): string {
  if (code === "EADDRINUSE") return `Another app is using port ${port}.`;
  if (code === "EACCES") return `Pond isn't allowed to use port ${port}.`;
  return "Pond couldn't start the Local API.";
}

/** Whether the Local API is listening, or why the last start failed. */
export type HttpServerStatus =
  | { running: true; port: number; host: string }
  | { running: false; error: string | null };

export function createRuntimeControls(deps: RuntimeDependencies) {
  let httpServer: RuntimeServer | null = null;
  let httpError: string | null = null;
  const policy = deps.httpPolicy ?? { enabled: true };
  let operations = Promise.resolve();

  /** Circé: a restart from a browser can land while the host starts or quits. */
  function serialize<T>(operation: () => Promise<T>) {
    const next = operations.then(operation);
    operations = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  async function listen(prefs: Prefs) {
    const port = policy.port ?? (prefs.api.port || DEFAULT_INGEST_PORT);
    const bind = policy.port ? "loopback" : prefs.api.bindAddress;
    try {
      /** The server outlives the Library whose window restarts it. */
      httpServer = await outsideLibrary(() => deps.startHttpServer(port, bind));
    } catch (error) {
      httpError = listenFailure(
        ListenErrorSchema.safeParse(error).data?.code,
        port,
      );
      throw error;
    }
    httpError = null;
    return { port: httpServer.port, host: httpServer.host };
  }

  async function closeHttpServer() {
    const previous = httpServer;
    httpServer = null;
    httpError = null;
    await previous?.close();
  }

  return {
    startHttpServer() {
      return serialize(async () => {
        if (httpServer) return { port: httpServer.port, host: httpServer.host };
        if (!policy.enabled) return {};
        return listen(await deps.getPrefs());
      });
    },
    closeHttpServer: () => serialize(closeHttpServer),
    httpServerStatus(): HttpServerStatus {
      return httpServer
        ? { running: true, port: httpServer.port, host: httpServer.host }
        : { running: false, error: httpError };
    },
    restartHttpServer() {
      return serialize(async (): Promise<{ port?: number }> => {
        if (!policy.enabled) return {};
        deps.invalidatePrefs();
        const prefs = await deps.getPrefs();
        try {
          await closeHttpServer();
        } catch (error) {
          deps.warn(
            "[pond] http close failed",
            error instanceof Error ? error : new Error(String(error)),
          );
        }
        return listen(prefs);
      });
    },
    async applyPrefsAtRuntime() {
      deps.invalidatePrefs();
      const prefs = await deps.getPrefs();
      await deps.setTrayVisible(prefs.quickCapture.menuBarIcon);
      deps.refreshTray();
      if (deps.isPackaged) {
        await deps.setLoginItemSettings({
          openAtLogin: prefs.quickCapture.launchAtLogin,
        });
      }
      deps.setCloseToTray(prefs.window.closeToTray === true);
      await deps.applyAppIcon(prefs.window);
    },
    async applyWindowPrefsAtRuntime() {
      deps.invalidatePrefs();
      const prefs = await deps.getPrefs();
      deps.setCloseToTray(prefs.window.closeToTray === true);
    },
  };
}
