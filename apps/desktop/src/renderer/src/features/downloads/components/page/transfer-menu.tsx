import {
  IconArrowRotateClockwise,
  IconCircleXmark,
  IconCopy,
  IconDownload,
  IconFolderOpen,
  IconMediaPause,
} from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import type { TransferJob } from "@shared/transfer-contracts";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { statusFeed } from "@/features/downloads/lib/status-feed";
import {
  transferActive,
  transferCanRetry,
  transferRevealable,
} from "@/features/downloads/lib/transfer-rows";
import { SpecContextMenu } from "@/shared/components/spec-context-menu";
import { isBrowserRuntime } from "@/shared/lib/platform";
import { notify } from "@/shared/lib/toast";

export const TRANSFER_JOBS_KEY = ["transfer-jobs"] as const;

const ACTIONS = {
  cancel: "transferJobs.cancel",
  dismiss: "transferJobs.dismiss",
  retry: "transferJobs.retry",
} as const;

async function runTransferAction(
  client: QueryClient,
  job: TransferJob,
  kind: keyof typeof ACTIONS,
) {
  const result = await window.pond.query(ACTIONS[kind], { id: job.id });
  if (!result.ok) {
    statusFeed.error(
      "Library Transfers",
      kind === "dismiss"
        ? result.error
        : "This transfer has already changed. Try again.",
    );
  }
  await client.invalidateQueries({ queryKey: TRANSFER_JOBS_KEY });
}

/** A visiting browser downloads a finished export instead; host paths mean nothing on its device. */
export function transferOpenable(job: TransferJob): boolean {
  return isBrowserRuntime()
    ? job.status === "completed" && job.browserDownload === true
    : transferRevealable(job);
}

export async function revealTransfer(job: TransferJob) {
  if (isBrowserRuntime()) {
    const result = await window.pond.query("transferJobs.download", {
      id: job.id,
    });
    if (!result.ok) statusFeed.error("Download", "This export is unavailable.");
    return;
  }
  const result = await window.pond.query("transferJobs.reveal", {
    path: job.request.destination,
  });
  if (!result.ok) statusFeed.error("Show in Finder", result.error);
}

function copyText(text: string, title: string) {
  void window.pond
    .query("clipboard.writeText", { text })
    .then(() => notify({ id: "copy-transfer", title }));
}

export function buildTransferMenuItems(
  job: TransferJob,
  client: QueryClient,
): Array<MenuItemSpec> {
  const error = job.status === "cancelled" ? "" : (job.error?.trim() ?? "");
  const browser = isBrowserRuntime();
  return [
    {
      label: browser ? "Download" : "Show in Finder",
      icon: browser ? <IconDownload /> : <IconFolderOpen />,
      hidden: !transferOpenable(job),
      onClick: () => void revealTransfer(job),
    },
    { type: "separator" },
    {
      label: "Retry Transfer",
      icon: <IconArrowRotateClockwise />,
      hidden: !transferCanRetry(job),
      onClick: () => void runTransferAction(client, job, "retry"),
    },
    {
      label: "Cancel Transfer",
      icon: <IconMediaPause />,
      hidden: job.status !== "running",
      onClick: () => void runTransferAction(client, job, "cancel"),
    },
    { type: "separator" },
    {
      label: "Copy Path",
      icon: <IconCopy />,
      hidden: browser,
      onClick: () => copyText(job.request.destination, "Path copied"),
    },
    {
      label: "Copy Error",
      icon: <IconCopy />,
      hidden: !error,
      onClick: () => copyText(error, "Error copied"),
    },
    { type: "separator" },
    {
      label: "Dismiss",
      icon: <IconCircleXmark />,
      hidden: transferActive(job),
      onClick: () => void runTransferAction(client, job, "dismiss"),
    },
  ];
}

export function TransferContextMenu({
  job,
  children,
}: {
  job: TransferJob;
  children: ReactElement;
}) {
  const client = useQueryClient();
  return (
    <SpecContextMenu buildItems={() => buildTransferMenuItems(job, client)}>
      {children}
    </SpecContextMenu>
  );
}
