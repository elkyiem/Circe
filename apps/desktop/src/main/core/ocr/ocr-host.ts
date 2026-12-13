import { app } from "electron";
import { ocrHelperPath } from "./ocr-helper";

/** Where this process finds `pond-ocr`, or null off macOS or when it was never built. */
export function hostOcrHelperPath(): string | null {
  return ocrHelperPath({
    platform: process.platform,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    cwd: process.cwd(),
  });
}
