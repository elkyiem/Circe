import type { Prefs } from "@pond/schema";

/**
 * A visiting browser has no Dock, so the App Icon color from Settings shows on
 * the tab instead. A Library's own logo still wins over it.
 */
export function followBrowserTabIcon(input: {
  read(): Prefs;
  subscribe(listener: (prefs: Prefs) => void): () => void;
  icons: ReadonlyMap<string, string>;
  fallback: string;
  show(href: string): void;
}) {
  let logo: string | null = null;
  let color = input.read().window.appIcon;
  const paint = () =>
    input.show(logo ?? input.icons.get(color) ?? input.fallback);
  paint();
  const stop = input.subscribe((prefs) => {
    if (prefs.window.appIcon === color) return;
    color = prefs.window.appIcon;
    paint();
  });
  return {
    stop,
    showLibraryLogo(next: string | null) {
      logo = next;
      paint();
    },
  };
}
