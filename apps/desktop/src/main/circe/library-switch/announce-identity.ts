import { IPC } from "../../../shared/constants";
import { broadcast } from "../../lib/broadcast";
import { libraryId } from "../../paths";

/** Circé: a browser shows the new name and logo as soon as either changes. */
export function announceLibraryIdentity(): void {
  broadcast(IPC.libraryIdentityChanged, libraryId());
}
