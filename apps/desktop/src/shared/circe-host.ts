/** Passed to the host's own windows when the Circé launcher started Pond with CIRCE_WEB=1. */
export const CIRCE_HOST_ARG = "--circe-host";

export function isCirceHostEnv(env: NodeJS.ProcessEnv): boolean {
  return (env.CIRCE_WEB ?? env.IRIS_WEB) === "1";
}
