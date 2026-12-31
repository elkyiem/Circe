import { copyFile, stat } from "node:fs/promises";
import { dialog, shell } from "electron";
import { z } from "zod";
import { messages } from "../../../shared/i18n";
import type { OkResult } from "../../../shared/query-contracts-shared";
import { inSecondWindowLibrary } from "../../core/open-library";
import { transferDelivery } from "../../core/transfer-delivery";
import type { TransferDelivery } from "../../core/transfer-delivery";
import {
  cancelOwnTransferJob,
  dismissOwnTransferJob,
  ownTransferJobs,
} from "../../core/transfer-jobs";
import type { createTransferJobStore } from "../../core/transfer-jobs";
import { retryTransferJob } from "../../core/transfer-operations";
import { query, StringParam } from "./params";
import type { QueryHandlerMap } from "./params";

const t = messages("dialogs");

export function createTransferJobQueries(dependencies: {
  delivery(): TransferDelivery | null;
  store(): Pick<
    ReturnType<typeof createTransferJobStore>,
    "list" | "cancel" | "dismiss"
  >;
  retry(id: string): Promise<OkResult>;
  chooseFile(filename: string): Promise<string | null>;
  copyFile(source: string, destination: string): Promise<void>;
}) {
  return {
    "transferJobs.list": query(
      z.object({}),
      () => dependencies.delivery()?.list() ?? dependencies.store().list(),
    ),
    "transferJobs.cancel": query(z.object({ id: StringParam }), ({ id }) =>
      dependencies.store().cancel(id),
    ),
    "transferJobs.dismiss": query(z.object({ id: StringParam }), ({ id }) =>
      dependencies.store().dismiss(id),
    ),
    "transferJobs.download": query(
      z.object({ id: StringParam }),
      async ({ id }) => {
        const owner = dependencies.delivery();
        if (!owner) {
          return {
            ok: false as const,
            error: "This transfer has no browser download.",
          };
        }
        const artifact = await owner.artifact(id);
        const destination = await dependencies.chooseFile(artifact.filename);
        if (!destination) {
          return { ok: false as const, reason: "cancelled" as const };
        }
        const current = await owner.artifact(id);
        await dependencies.copyFile(current.path, destination);
        return { ok: true as const };
      },
    ),
    "transferJobs.retry": query(
      z.object({ id: StringParam }),
      ({ id }) => dependencies.delivery()?.retry(id) ?? dependencies.retry(id),
    ),
    "transferJobs.reveal": query(
      z.object({ path: StringParam }),
      async ({ path }) => {
        const exported = (await dependencies.store().list()).some(
          (job) =>
            job.status === "completed" &&
            job.request.kind.startsWith("export_") &&
            job.request.destination === path,
        );
        if (!exported || !(await stat(path).catch(() => null))) {
          return { ok: false, error: "This export is no longer there." };
        }
        shell.showItemInFolder(path);
        return { ok: true };
      },
    ),
  } satisfies QueryHandlerMap;
}

export const transferJobsQueries = createTransferJobQueries({
  /** Browsers show the first window's Library, so a second window's jobs never go through their owner. */
  delivery: () => (inSecondWindowLibrary() ? null : transferDelivery()),
  store: () => ({
    list: ownTransferJobs,
    cancel: cancelOwnTransferJob,
    dismiss: dismissOwnTransferJob,
  }),
  retry: retryTransferJob,
  chooseFile: async (filename) => {
    const chosen = await dialog.showSaveDialog({
      title: t("exportFilesTitle"),
      defaultPath: filename,
    });
    return chosen.canceled ? null : (chosen.filePath ?? null);
  },
  copyFile,
});
