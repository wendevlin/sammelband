import {
  CALENDAR_FORMATS,
  type CalendarFormat,
  EXPORT_FORMATS,
  type ExportFormat,
  type ExportProfileSnapshot,
  type ExportProfileSpec,
  type ExportPurpose,
} from "@sammelband/shared";
import { getLocale } from "#lib/i18n.ts";
import { m } from "#lib/paraglide/messages.js";

export function formatLabel(format: ExportFormat | CalendarFormat): string {
  return {
    a4: m.export_format_a4,
    "a4-landscape": m.export_format_a4_landscape,
    a5: m.export_format_a5,
    "a5-landscape": m.export_format_a5_landscape,
    "square-21": m.export_format_square_21,
    letter: m.export_format_letter,
    a3: m.export_format_a3,
    "a3-landscape": m.export_format_a3_landscape,
    "square-30": m.export_format_square_30,
  }[format]();
}

const FORMATS: readonly string[] = [...EXPORT_FORMATS, ...CALENDAR_FORMATS];

export function purposeLabel(purpose: ExportPurpose): string {
  return {
    home: m.export_purpose_home,
    print: m.export_purpose_print,
    screen: m.export_purpose_screen,
  }[purpose]();
}

/** Built-in profiles with a name of their own (not just their page format). */
const NAMED: Record<string, () => string> = {
  "print:a4-landscape": m.export_profile_print_a4_landscape,
  "print:saal-layflat-275x193": m.export_profile_saal_layflat,
};

/** A profile's name: its own, or for built-in ones the page format (or a service). */
export function profileLabel(profile: Pick<ExportProfileSnapshot, "id" | "builtin" | "name">) {
  if (!profile.builtin) return profile.name ?? "";
  const named = NAMED[profile.id];
  if (named) return named();
  // "print:a4", "calendar-print:a3": the page format follows the colon.
  const format = profile.id.split(":")[1] ?? "";
  return FORMATS.includes(format)
    ? formatLabel(format as ExportFormat | CalendarFormat)
    : profile.id;
}

/** A size in mm, as this language writes numbers (one decimal at most). */
export const formatMm = (mm: number) =>
  new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 1 }).format(mm);

/** What a profile makes, in a line: "275 × 193 mm · 3 mm bleed · spreads · 26–160 pages · separate cover". */
export function profileSummary(spec: ExportProfileSpec): string {
  const parts = [
    m.export_profile_size({
      width: formatMm(spec.pageWidthMm),
      height: formatMm(spec.pageHeightMm),
    }),
  ];
  if (spec.bleedMm > 0) parts.push(m.export_profile_bleed({ bleed: formatMm(spec.bleedMm) }));
  if (spec.kind === "calendar") {
    parts.push(m.export_profile_calendar_pages(), m.export_profile_dpi({ dpi: spec.dpi }));
    return parts.join(" · ");
  }
  if (spec.layout === "spread") parts.push(m.export_profile_spreads());
  const { min, max } = spec.pages;
  if (min !== null && max !== null) parts.push(m.export_profile_pages_range({ min, max }));
  else if (min !== null) parts.push(m.export_profile_pages_min({ min }));
  else if (max !== null) parts.push(m.export_profile_pages_max({ max }));
  if (spec.cover.mode === "separate") parts.push(m.export_profile_cover_separate());
  if (spec.cover.mode === "none") parts.push(m.export_profile_cover_none());
  parts.push(m.export_profile_dpi({ dpi: spec.dpi }));
  return parts.join(" · ");
}

/** A page (or spread) preview's size in px: its proportions, at most `h` high and `w` wide. */
export function previewSize(spec: ExportProfileSpec, h = 40, w = 48) {
  const width = spec.pageWidthMm * (spec.layout === "spread" ? 2 : 1);
  const k = Math.min(h / spec.pageHeightMm, w / width);
  return { width: Math.round(width * k), height: Math.round(spec.pageHeightMm * k) };
}
