import { textSizeScale } from "@pond/schema";
import type { Prefs } from "@pond/schema";

/** The desktop inserts these from main (`main/lib/follow-text-size.ts`). A browser sets them on its own page. */
const SCALES = ["--ds-text-scale", "--ds-icon-scale", "--ds-text-row-scale"];

function apply(prefs: Prefs): void {
  const scale = String(textSizeScale(prefs.window.textSize));
  for (const name of SCALES)
    document.documentElement.style.setProperty(name, scale);
}

export function followBrowserTextSize(input: {
  read(): Prefs;
  subscribe(listener: (prefs: Prefs) => void): () => void;
}) {
  apply(input.read());
  return input.subscribe(apply);
}
