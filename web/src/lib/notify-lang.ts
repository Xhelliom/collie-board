import { getLocale, hasPreference } from "@/i18n";
import { setNotifyPrefs } from "@/lib/api";

/**
 * Tell the bridge which language to write pushes in (ADR 0070). Only a device where a language was
 * picked speaks: one left on the default must not undo another's choice.
 * shortcut: one language for the whole bridge, last device wins — key it on the push subscription if
 * two people want two languages.
 */
export function syncNotifyLang(): void {
  if (hasPreference()) void setNotifyPrefs({ lang: getLocale() }).catch(() => {});
}
