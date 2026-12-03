import {
  type CALENDAR_COLORS,
  type CalendarLocale,
  type CalendarSettings,
  calendarLocaleFor,
  defaultCalendarSettings,
  isLightColor,
} from "@sammelband/shared";
import { getLocale } from "#lib/i18n.ts";
import { m } from "#lib/paraglide/messages.js";
import { auth } from "#lib/stores/auth.svelte.ts";

// Calendar albums in the web app: what a new calendar starts with, and the
// names of the calendar languages and colours.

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

export function calendarColorLabel(id: (typeof CALENDAR_COLORS)[number]["id"]): string {
  return {
    sage: m.calendar_color_sage,
    mist: m.calendar_color_mist,
    lavender: m.calendar_color_lavender,
    rose: m.calendar_color_rose,
    peach: m.calendar_color_peach,
    sand: m.calendar_color_sand,
    mustard: m.calendar_color_mustard,
    terracotta: m.calendar_color_terracotta,
    petrol: m.calendar_color_petrol,
    forest: m.calendar_color_forest,
    wine: m.calendar_color_wine,
    charcoal: m.calendar_color_charcoal,
  }[id]();
}

/** The text colour that reads on a month's colour (the PDF's dark text or white). */
export const inkOn = (fill: string) => (isLightColor(fill) ? "#2F1C1A" : "#FFFFFF");
