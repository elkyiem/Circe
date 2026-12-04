import type { Prefs } from "@pond/schema";
import { FEEDBACK_EVENTS, FEEDBACK_MESSAGES } from "@shared/feedback";
import { z } from "zod";

/** The visiting device's notification constructor, absent where the browser has none. */
export interface NotificationSurface {
  readonly permission: NotificationPermission;
  new (title: string, options?: NotificationOptions): object;
}

const Feedback = z.strictObject({ event: z.enum(FEEDBACK_EVENTS) });

/** Renderer sound already played; notifications belong to the visiting device. */
export function browserFeedback(
  params: Record<string, z.infer<ReturnType<typeof z.json>>>,
  prefs: Prefs,
  notifications: NotificationSurface | undefined,
) {
  const { event } = Feedback.parse(params);
  if (
    prefs.feedback.notifications[event] &&
    notifications?.permission === "granted"
  ) {
    try {
      new notifications(FEEDBACK_MESSAGES[event].title, {
        silent: true,
      });
    } catch {
      /** Some browsers expose permission without permitting this notification surface. */
    }
  }
  return { ok: true };
}
