// Calendar albums: an album of twelve sections, one per month, from a start
// month on. What month a section is follows from its place (and the start),
// so nothing about months is stored on the sections. The month names are
// tables of their own instead of `Intl`, so the browser and the PDF always
// agree, and Austrian German has its "Jänner".

export const ALBUM_KINDS = ["book", "calendar"] as const;
export type AlbumKind = (typeof ALBUM_KINDS)[number];

/** A calendar has one section per month. */
export const CALENDAR_MONTHS = 12;

export const CALENDAR_LOCALES = ["de-AT", "de-DE", "en"] as const;
export type CalendarLocale = (typeof CALENDAR_LOCALES)[number];

/** How a month is labelled, in the app and at the bottom of its PDF page. */
export type MonthLabelStyle = {
  /** The month's number and name, only the number, or only the name. */
  show: "number_name" | "number" | "name";
  /** "1" or "01". */
  number: "plain" | "padded";
  /** "Jänner" or "Jän". */
  name: "long" | "short";
  uppercase: boolean;
  /** Noto Sans or Playfair Display, as in the app. */
  font: "sans" | "serif";
  bold: boolean;
  /** The year after the month. */
  year: boolean;
  /**
   * Where the month goes on its PDF page: in a strip below the photos, in a
   * slim strip (more room for the photos), or on the photos at the bottom,
   * white on a shade, while the photos fill the page.
   */
  placement: MonthPlacement;
};

export const MONTH_PLACEMENTS = ["strip", "slim", "overlay"] as const;
export type MonthPlacement = (typeof MONTH_PLACEMENTS)[number];

export type CalendarSettings = {
  /** 1–12. */
  startMonth: number;
  startYear: number;
  locale: CalendarLocale;
  label: MonthLabelStyle;
};

export const MIN_CALENDAR_YEAR = 1900;
export const MAX_CALENDAR_YEAR = 2200;

const MONTH_NAMES: Record<CalendarLocale, { long: string[]; short: string[] }> = {
  "de-AT": {
    long: [
      "Jänner",
      "Februar",
      "März",
      "April",
      "Mai",
      "Juni",
      "Juli",
      "August",
      "September",
      "Oktober",
      "November",
      "Dezember",
    ],
    short: ["Jän", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
  },
  "de-DE": {
    long: [
      "Januar",
      "Februar",
      "März",
      "April",
      "Mai",
      "Juni",
      "Juli",
      "August",
      "September",
      "Oktober",
      "November",
      "Dezember",
    ],
    short: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
  },
  en: {
    long: [
      "January",
      "February",
      "March",
      "April",
      "May",
      "June",
      "July",
      "August",
      "September",
      "October",
      "November",
      "December",
    ],
    short: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
};

export const DEFAULT_MONTH_LABEL: MonthLabelStyle = {
  show: "name",
  number: "padded",
  name: "long",
  uppercase: false,
  font: "serif",
  bold: false,
  year: false,
  placement: "strip",
};

/**
 * Settings for a new calendar: from January of the coming year (from
 * September on, calendars are made for the next one), in the given language.
 */
export function defaultCalendarSettings(
  locale: CalendarLocale,
  now: Date = new Date(),
): CalendarSettings {
  const year = now.getFullYear() + (now.getMonth() >= 8 ? 1 : 0);
  return { startMonth: 1, startYear: year, locale, label: { ...DEFAULT_MONTH_LABEL } };
}

/** The calendar language closest to a UI language ("de" is German German). */
export function calendarLocaleFor(uiLocale: string): CalendarLocale {
  if (uiLocale === "de-AT") return "de-AT";
  return uiLocale.startsWith("de") ? "de-DE" : "en";
}

/** Month `index` (0–11) of the calendar: its month (1–12) and year. */
export function calendarMonth(
  settings: Pick<CalendarSettings, "startMonth" | "startYear">,
  index: number,
): { month: number; year: number } {
  const n = settings.startMonth - 1 + index;
  return { month: (n % 12) + 1, year: settings.startYear + Math.floor(n / 12) };
}

/** A month's name (month 1–12). */
export function monthName(
  locale: CalendarLocale,
  month: number,
  style: MonthLabelStyle["name"],
): string {
  return MONTH_NAMES[locale][style][month - 1] ?? "";
}

/** The parts of month `index`'s label; parts it doesn't show are null. */
export function monthLabelParts(
  settings: CalendarSettings,
  index: number,
): { number: string | null; name: string | null; year: string | null } {
  const { month, year } = calendarMonth(settings, index);
  const { label } = settings;
  const caps = (s: string) => (label.uppercase ? s.toLocaleUpperCase(settings.locale) : s);
  return {
    number:
      label.show === "name"
        ? null
        : label.number === "padded"
          ? String(month).padStart(2, "0")
          : String(month),
    name: label.show === "number" ? null : caps(monthName(settings.locale, month, label.name)),
    year: label.year ? String(year) : null,
  };
}

/** Month `index`'s label as one line of text, e.g. "01 Jänner 2027". */
export function monthLabel(settings: CalendarSettings, index: number): string {
  const { number, name, year } = monthLabelParts(settings, index);
  return [number, name, year].filter(Boolean).join(" ");
}

/** The calendar's year for its cover: "2027", or "2027/28" across a new year. */
export function calendarYears(settings: Pick<CalendarSettings, "startMonth" | "startYear">) {
  const last = calendarMonth(settings, CALENDAR_MONTHS - 1).year;
  if (last === settings.startYear) return String(settings.startYear);
  return `${settings.startYear}/${String(last).slice(-2)}`;
}
