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
   * slim strip (more room for the photos), or in a tile of its own at the
   * bottom of the photos' collage.
   */
  placement: MonthPlacement;
  /** Left, in the middle or right of the page (a tile: in that corner). */
  align: MonthAlign;
};

export const MONTH_PLACEMENTS = ["strip", "slim", "tile"] as const;
export type MonthPlacement = (typeof MONTH_PLACEMENTS)[number];
export const MONTH_ALIGNS = ["left", "center", "right"] as const;
export type MonthAlign = (typeof MONTH_ALIGNS)[number];

export type CalendarSettings = {
  /** 1–12. */
  startMonth: number;
  startYear: number;
  locale: CalendarLocale;
  label: MonthLabelStyle;
  /**
   * The colour behind every month's label in the PDF (its strip or tile),
   * "#rrggbb", or null for none.
   */
  color: string | null;
  /** A colour of its own for each month of the year (January first), else null. */
  monthColors: (string | null)[];
};

/** A colour as calendars store it. */
export const CALENDAR_COLOR = /^#[0-9a-f]{6}$/;

/** Soft colours to pick from, besides any other. */
export const CALENDAR_COLORS = [
  { id: "sage", color: "#b7c9b0" },
  { id: "mist", color: "#b4c6d8" },
  { id: "lavender", color: "#c8bfdf" },
  { id: "rose", color: "#e8c1c3" },
  { id: "peach", color: "#f2cfb4" },
  { id: "sand", color: "#e9dcc2" },
  { id: "mustard", color: "#dcbf6e" },
  { id: "terracotta", color: "#c9876a" },
  { id: "petrol", color: "#4e7a80" },
  { id: "forest", color: "#5b7657" },
  { id: "wine", color: "#7d3a47" },
  { id: "charcoal", color: "#3e4147" },
] as const;

/** Month `index`'s colour: its own, else the calendar's, else null. */
export function monthColor(settings: CalendarSettings, index: number): string | null {
  const { month } = calendarMonth(settings, index);
  return settings.monthColors[month - 1] ?? settings.color;
}

/** Whether dark text reads better on `color` than white (by its luminance). */
export function isLightColor(color: string): boolean {
  const channel = (i: number) => {
    const c = Number.parseInt(color.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
  // Where white and near-black text have the same contrast.
  return luminance > 0.18;
}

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
  align: "center",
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
  return {
    startMonth: 1,
    startYear: year,
    locale,
    label: { ...DEFAULT_MONTH_LABEL },
    color: null,
    monthColors: Array<string | null>(CALENDAR_MONTHS).fill(null),
  };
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
