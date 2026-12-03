import {
  type CalendarLocale,
  type CalendarSettings,
  calendarLocaleFor,
  defaultCalendarSettings,
} from "@sammelband/shared";
import { getLocale } from "#lib/i18n.ts";
import { m } from "#lib/paraglide/messages.js";
import { auth } from "#lib/stores/auth.svelte.ts";

// Calendar albums in the web app: what a new calendar starts with, and the
// names of the calendar languages.

/**
 * The months' language for a new calendar: the UI language, and for German
 * in a Sammelband on Austrian time, Austrian German ("Jänner").
 */
export function defaultCalendarLocale(): CalendarLocale {
  const ui = getLocale();
  if (ui.startsWith("de") && auth.tenant?.timezone === "Europe/Vienna") return "de-AT";
  return calendarLocaleFor(ui);
}

/** Settings for a new calendar. */
export const newCalendarSettings = (): CalendarSettings =>
  defaultCalendarSettings(defaultCalendarLocale());

export function calendarLocaleLabel(locale: CalendarLocale): string {
  return {
    "de-AT": m.calendar_locale_de_at,
    "de-DE": m.calendar_locale_de_de,
    en: m.calendar_locale_en,
  }[locale]();
}
