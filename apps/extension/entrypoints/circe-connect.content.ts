import { SOURCES } from "@pond/schema/source-ids";
import { z } from "zod";
import { sendMessage } from "@/utils/messaging";

const ConnectSourceMessage = z.object({
  type: z.literal("iris-connect-source"),
  source: z.enum(SOURCES),
});

/** A content script left behind by an extension reload can't reach the background, and the page has nowhere to show it. */
function ignoreOrphaned() {}

export default defineContentScript({
  matches: ["http://*/*", "https://*/*"],
  main(context) {
    context.addEventListener(window, "message", (event) => {
      if (event.source !== window || event.origin !== location.origin) return;
      const message = ConnectSourceMessage.safeParse(event.data);
      if (!message.success) return;
      /** The background also checks the sender against the privately paired host. */
      void sendMessage("irisConnectSource", {
        source: message.data.source,
      }).catch(ignoreOrphaned);
    });
  },
});
