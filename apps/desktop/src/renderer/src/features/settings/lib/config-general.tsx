import {
  CheckNowRow,
  WhatsNewRow,
} from "@/features/settings/components/sections/general";
import { BrowserSessionRow } from "@/features/settings/components/sections/general/browser-session";
import { NotificationPreferences } from "@/features/settings/components/sections/general/feedback";
import { LocalApiTokenRow } from "@/features/settings/components/sections/general/local-api-token";
import {
  MarkdownDefaultAppRow,
  MarkdownQuickLookRow,
} from "@/features/settings/components/sections/general/markdown-files";
import { SidebarPreferences } from "@/features/settings/components/sections/general/sidebar";
import { SystemPreferences } from "@/features/settings/components/sections/general/system-preferences";
import {
  defineCustomSection,
  group,
} from "@/features/settings/lib/engine-types";

import { messages } from "@shared/i18n";
import { isBrowserRuntime, isCirce, isMacHost } from "@/shared/lib/platform";
import { SHORTCUT_PLATFORM } from "@/shared/lib/shortcuts";
import { notify } from "@/shared/lib/toast";

const t = messages("settingsGeneral");

const BROWSER = isBrowserRuntime();
/** Circé runs from source, so it shows What's New but never Pond's updater. */
const CIRCE = isCirce();
const IS_MAC = BROWSER ? isMacHost() : SHORTCUT_PLATFORM === "mac";
const IS_WINDOWS = BROWSER ? !IS_MAC : SHORTCUT_PLATFORM === "windows";
const HOST = IS_MAC ? "Mac host" : "host computer";

function applyFailed(): void {
  notify({
    id: "settings-apply-error",
    title: t("applyFailedTitle"),
    description: t("applyFailedDescription"),
  });
}

function runApply(
  channel:
    | "quickCapture.applyPrefs"
    | "system.applyPrefs"
    | "window.applyPrefs"
    | "updates.applyPrefs",
): void {
  /** Main reports a failed apply as a result, not a rejection. */
  void window.pond.query(channel, {}).then((result) => {
    if (!result.ok) applyFailed();
  }, applyFailed);
}

export const generalSection = defineCustomSection({
  title: t("sectionTitle"),
  description: BROWSER
    ? `Startup, networking and desktop windows on your ${HOST}.`
    : IS_WINDOWS
      ? t("sectionDescriptionNotificationArea")
      : t("sectionDescriptionMenuBar"),
  groups: [
    group.prefs("system", {
      title: t("languageGroupTitle"),
      items: [
        {
          control: "select",
          key: "language",
          title: t("languageTitle"),
          description: t("languageDescription"),
          keywords: [
            "language",
            "locale",
            "translation",
            "Chinese",
            "中文",
            "Korean",
            "한국어",
          ],
          /** Each language keeps its own name, so a reader can find theirs in any interface language. */
          options: [
            { value: "system", label: t("languageSystemLabel") },
            { value: "en", label: "English" },
            { value: "zh-CN", label: "简体中文" },
            { value: "ko", label: "한국어" },
          ],
        },
      ],
    }),
    group.prefs("window", {
      title: BROWSER ? "Host Startup" : t("startupGroupTitle"),
      items: [
        {
          control: "select",
          key: "startupPage",
          title: t("startupPageTitle"),
          description: t("startupPageDescription"),
          options: [
            { value: "continue", label: t("startupLastScreenLabel") },
            { value: "library", label: t("startupLibraryLabel") },
            { value: "sources", label: t("startupSourcesLabel") },
            { value: "trash", label: t("startupTrashLabel") },
            { value: "settings", label: t("startupSettingsLabel") },
          ],
        },
        {
          control: "switch",
          key: "launchAtLogin",
          title: t("launchAtLoginTitle"),
          description: BROWSER
            ? `Start Circé when you sign in to your ${HOST}.`
            : t("launchAtLoginDescription"),
          prefsKey: "quickCapture",
          apply: () => runApply("quickCapture.applyPrefs"),
        },
        {
          control: "switch",
          key: "launchHidden",
          title: t("launchHiddenTitle"),
          description: BROWSER
            ? "Keep the host running without opening its desktop window."
            : t("launchHiddenDescription"),
          apply: () => runApply("window.applyPrefs"),
        },
      ],
    }),
    group.prefs("system", {
      title: BROWSER ? "Host System" : t("systemGroupTitle"),
      items: [
        {
          control: "select",
          key: "proxyMode",
          title: t("proxyTitle"),
          description: BROWSER
            ? `How your ${HOST} reaches Sources and providers.`
            : t("proxyDescription"),
          options: [
            { value: "system", label: t("proxySystemLabel") },
            { value: "direct", label: t("proxyDirectLabel") },
            { value: "manual", label: t("proxyManualLabel") },
          ],
          apply: () => runApply("system.applyPrefs"),
        },
        {
          control: "custom",
          key: "proxy-url",
          title: t("manualProxyTitle"),
          visible: (v) => v.proxyMode === "manual",
          render: () => <SystemPreferences />,
        },
        {
          control: "switch",
          key: "hardwareAcceleration",
          title: t("hardwareAccelerationTitle"),
          description: BROWSER
            ? "Use the host GPU after restarting Circé on the host."
            : t("hardwareAccelerationDescription"),
          apply: () => runApply("system.applyPrefs"),
        },
        {
          control: "select",
          key: "dockVisibility",
          title: t("dockVisibilityTitle"),
          description: t("dockVisibilityDescription"),
          visible: () => IS_MAC,
          options: [
            { value: "automatic", label: t("dockAutomaticLabel") },
            { value: "always", label: t("dockAlwaysLabel") },
          ],
          apply: () => runApply("system.applyPrefs"),
        },
        {
          control: "custom",
          key: "markdown-default-app",
          title: t("markdownDefaultAppTitle"),
          /** These act on the Mac that shows them, which a browser isn't. */
          visible: () => IS_MAC && !BROWSER,
          render: () => <MarkdownDefaultAppRow />,
        },
        {
          control: "custom",
          key: "markdown-quick-look",
          title: t("markdownQuickLookTitle"),
          /** These act on the Mac that shows them, which a browser isn't. */
          visible: () => IS_MAC && !BROWSER,
          render: () => <MarkdownQuickLookRow />,
        },
      ],
    }),
    group.prefs("window", {
      title: BROWSER ? "Host Desktop Window" : t("windowGroupTitle"),
      items: [
        {
          control: "switch",
          key: "restorePosition",
          title: t("restorePositionTitle"),
          description: BROWSER
            ? "Restore the desktop window position on the host."
            : t("restorePositionDescription"),
          apply: () => runApply("window.applyPrefs"),
        },
        {
          control: "switch",
          key: "closeToTray",
          title: t("closeToTrayTitle"),
          description: BROWSER
            ? "Keep your Library available when the host’s desktop window closes."
            : t("closeToTrayDescription"),
          apply: () => runApply("window.applyPrefs"),
        },
        {
          control: "range",
          key: "interfaceZoom",
          title: t("interfaceZoomTitle"),
          visible: () => !BROWSER,
          description: t("interfaceZoomDescription"),
          min: 50,
          max: 200,
          step: 5,
          suffix: "%",
        },
      ],
    }),
    group.prefs("window", {
      title: "Browser",
      visible: () => BROWSER,
      items: [
        {
          control: "range",
          key: "interfaceZoom",
          title: "Interface Zoom",
          description: "Adjust this browser’s interface size.",
          min: 50,
          max: 200,
          step: 5,
          suffix: "%",
        },
      ],
    }),
    group.plain({
      items: [
        {
          control: "custom",
          key: "sidebar",
          title: t("sidebarTitle"),
          keywords: ["destinations", "counts", "double-click"],
          standalone: true,
          render: () => <SidebarPreferences />,
        },
      ],
    }),
    group.prefs("tagPicker", {
      title: t("tagPickerGroupTitle"),
      items: [
        {
          control: "select",
          key: "layout",
          title: t("tagLayoutTitle"),
          description: t("tagLayoutDescription"),
          options: [
            { value: "list", label: t("tagLayoutListLabel") },
            { value: "grid", label: t("tagLayoutGridLabel") },
          ],
        },
        {
          control: "select",
          key: "gridSize",
          title: t("tagGridSizeTitle"),
          visible: (v) => v.layout === "grid",
          description: t("tagGridSizeDescription"),
          options: [
            { value: "sm", label: t("sizeSmallLabel") },
            { value: "md", label: t("sizeMediumLabel") },
            { value: "lg", label: t("sizeLargeLabel") },
          ],
        },
        {
          control: "switch",
          key: "showStarred",
          title: t("starredTagsTitle"),
          visible: (v) => v.layout === "grid",
          description: t("starredTagsDescription"),
        },
        {
          control: "switch",
          key: "showRecently",
          title: t("recentTagsTitle"),
          visible: (v) => v.layout === "grid",
          description: t("recentTagsDescription"),
        },
        {
          control: "switch",
          key: "showRecommended",
          title: t("recommendedTagsTitle"),
          description: t("recommendedTagsDescription"),
        },
        {
          control: "switch",
          key: "showCounts",
          title: t("tagCountsTitle"),
          description: t("tagCountsDescription"),
        },
        {
          control: "switch",
          key: "pinned",
          title: t("keepTagPickerOpenTitle"),
          description: t("keepTagPickerOpenDescription"),
        },
      ],
    }),
    group.plain({
      title: t("notificationsTitle"),
      items: [
        {
          control: "custom",
          key: "notifications",
          title: t("notificationsTitle"),
          keywords: ["alerts", "extension", "auto import"],
          standalone: true,
          render: () => <NotificationPreferences />,
        },
      ],
    }),
    group.prefs("quickCapture", {
      title: BROWSER
        ? "Host Menu Bar"
        : IS_WINDOWS
          ? t("notificationAreaGroupTitle")
          : t("menuBarGroupTitle"),
      items: [
        {
          control: "switch",
          key: "menuBarIcon",
          title: IS_WINDOWS
            ? t("notificationAreaIconTitle")
            : t("menuBarIconTitle"),
          description: BROWSER
            ? `Show Circé in your ${HOST}’s ${IS_MAC ? "menu bar" : "notification area"}.`
            : IS_WINDOWS
              ? t("notificationAreaIconDescription")
              : t("menuBarIconDescription"),
          apply: () => runApply("quickCapture.applyPrefs"),
        },
        {
          control: "select",
          key: "menuBarDotSize",
          title: t("activityDotTitle"),
          description: t("activityDotDescription"),
          keywords: ["indicator", "badge", "running", "saving"],
          visible: () => IS_MAC,
          options: [
            { value: "small", label: t("sizeSmallLabel") },
            { value: "medium", label: t("sizeMediumLabel") },
            { value: "large", label: t("sizeLargeLabel") },
          ],
          apply: () => runApply("quickCapture.applyPrefs"),
        },
      ],
    }),
    group.plain({
      title: "Browser Connection",
      visible: () => BROWSER,
      items: [
        {
          control: "custom",
          key: "browser-session",
          title: "This Browser",
          keywords: ["disconnect", "sign out", "session"],
          render: () => <BrowserSessionRow />,
        },
      ],
    }),
    group.plain({
      title: t("integrationsGroupTitle"),
      visible: () => IS_MAC,
      items: [
        {
          control: "custom",
          key: "localApiToken",
          title: t("localApiTokenTitle"),
          keywords: ["local API", "token", "scripts"],
          render: () => <LocalApiTokenRow />,
        },
      ],
    }),
    group.prefs("updates", {
      title: CIRCE ? "What's New" : t("updatesGroupTitle"),
      items: [
        {
          control: "switch",
          key: "autoInstall",
          title: t("automaticUpdatesTitle"),
          description: t("automaticUpdatesDescription"),
          visible: () => !CIRCE,
          apply: () => runApply("updates.applyPrefs"),
        },
        {
          control: "custom",
          key: "check-now",
          title: t("checkForUpdatesTitle"),
          visible: () => !CIRCE,
          render: () => <CheckNowRow />,
        },
        {
          control: "custom",
          key: "whats-new",
          title: t("whatsNewTitle"),
          keywords: ["changelog", "release notes", "version"],
          render: () => <WhatsNewRow />,
        },
      ],
    }),
  ],
});
