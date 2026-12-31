import type { QueryResult } from "@shared/query-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { SizeLimitNotice } from "./size-limit-notice";

type Guard = QueryResult<"storage.guardState">;

const UNDER: Guard = {
  state: "ok",
  pondBytes: 1,
  capBytes: null,
  warnBytes: null,
  action: "warn",
  appliedAt: new Date(0).toISOString(),
};
const OVER: Guard = { ...UNDER, state: "exceeded", capBytes: 1 };

const asked = () => vi.mocked(bridge.api.query).mock.calls.length;

it("shows the size limit of this window's Library, not the one in the event", async () => {
  let guard = UNDER;
  bridge.use({ query: { "storage.guardState": () => guard } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <QueryClientProvider client={new QueryClient()}>
        <SizeLimitNotice />
      </QueryClientProvider>,
    ),
  );

  const before = asked();
  await act(async () => bridge.emit("onStorageStatus", OVER));
  await vi.waitFor(() => expect(asked()).toBeGreaterThan(before));
  expect(host.textContent).toBe("");

  guard = OVER;
  await act(async () => bridge.emit("onStorageStatus", UNDER));
  await vi.waitFor(() =>
    expect(host.textContent).toContain("Library size limit reached"),
  );

  await act(async () => root.unmount());
  host.remove();
});
