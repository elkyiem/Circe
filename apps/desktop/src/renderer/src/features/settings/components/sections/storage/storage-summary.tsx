import { Button, Settings } from "@pond/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { formatBytes } from "@/shared/lib/format";
import { systemLocale } from "@/shared/lib/system-locale";
import { StorageBreakdown } from "./breakdown";
import { refreshStorage, useStorageSnapshot } from "./lib/queries";

export function StorageSummary() {
  const query = useStorageSnapshot();
  const client = useQueryClient();
  const data = query.data;
  const guard = useQuery({
    queryKey: ["storage-guard"],
    queryFn: () => window.pond.query("storage.guardState", {}),
  });
  useEffect(
    () =>
      window.pond.onStorageStatus((status) => {
        client.setQueryData(["storage-guard"], status);
      }),
    [client],
  );
  return (
    <Settings.List>
      <Settings.Item>
        <Settings.ItemDetails>
          <Settings.ItemTitle>Library Size</Settings.ItemTitle>
          <Settings.ItemDescription>
            {data
              ? `${formatBytes(data.pondBytes)} used · ${formatBytes(data.deviceFreeBytes)} available of ${formatBytes(data.deviceTotalBytes)} · Updated ${new Date(data.computedAt).toLocaleTimeString(systemLocale, { hour: "numeric", minute: "2-digit" })}`
              : query.isError
                ? "Couldn't measure storage."
                : "Measuring storage"}
          </Settings.ItemDescription>
        </Settings.ItemDetails>
        <Settings.ItemControl>
          <Button
            size="sm"
            variant="secondary"
            loading={query.isFetching}
            onClick={() => void refreshStorage(client)}
          >
            Refresh
          </Button>
        </Settings.ItemControl>
      </Settings.Item>
      {guard.data && guard.data.state !== "ok" ? (
        <Settings.Item>
          <Settings.ItemDetails>
            <Settings.ItemTitle>
              {guard.data.state === "exceeded"
                ? "Library size limit reached"
                : "Library is approaching its size limit"}
            </Settings.ItemTitle>
            <Settings.ItemDescription role="status">
              {guard.data.state === "exceeded" &&
              guard.data.action === "pauseSync"
                ? "Fetching is paused. Increase the limit or free space to resume."
                : guard.data.state === "exceeded" &&
                    guard.data.action === "pauseVideo"
                  ? "Automatic video downloads are paused. Increase the limit or free space to resume."
                  : "Increase the limit or free space in the Library."}
            </Settings.ItemDescription>
          </Settings.ItemDetails>
        </Settings.Item>
      ) : null}
      {data ? <StorageBreakdown breakdown={data.breakdown} /> : null}
    </Settings.List>
  );
}
