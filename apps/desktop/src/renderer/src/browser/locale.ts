import { setLocale } from "@shared/i18n";
import { isLocale } from "@shared/i18n/locales";

/** The language the Library window resolved, so a preview window opens in it too. */
export const BROWSER_LOCALE_KEY = "circe:interface-locale";

export function followLibraryLocale(): void {
  const stored = localStorage.getItem(BROWSER_LOCALE_KEY);
  if (stored && isLocale(stored)) setLocale(stored);
}
