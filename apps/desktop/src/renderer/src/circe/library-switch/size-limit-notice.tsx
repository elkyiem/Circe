import { Settings } from "@pond/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

/** Circé: says in Settings when the open Library nears or passes its size limit. */
export function SizeLimitNotice() {
  const client = useQueryClient();
  const guard = useQuery({
    queryKey: ["storage-guard"],
    queryFn: () => window.pond.query("storage.guardState", {}),
  });
  /** The event reaches every window, so each one asks about the Library it shows. */
  useEffect(
    () =>
      window.pond.onStorageStatus(
        () => void client.invalidateQueries({ queryKey: ["storage-guard"] }),
      ),
    [client],
  );
  if (!guard.data || guard.data.state === "ok") return null;
  const { state, action } = guard.data;
  return (
    <Settings.Item>
      <Settings.ItemDetails>
        <Settings.ItemTitle>
          {state === "exceeded"
            ? "Library size limit reached"
            : "Library is approaching its size limit"}
        </Settings.ItemTitle>
        <Settings.ItemDescription role="status">
          {state === "exceeded" && action === "pauseSync"
            ? "Fetching is paused. Increase the limit or free space to resume."
            : state === "exceeded" && action === "pauseVideo"
              ? "Automatic video downloads are paused. Increase the limit or free space to resume."
              : "Increase the limit or free space in the Library."}
        </Settings.ItemDescription>
      </Settings.ItemDetails>
    </Settings.Item>
  );
}
