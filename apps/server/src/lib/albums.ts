import {
  ALBUM_KINDS,
  type AlbumKind,
  type Album as ApiAlbum,
  CALENDAR_COLOR,
  CALENDAR_LOCALES,
  CALENDAR_MONTHS,
  type CalendarSettings,
  DEFAULT_MONTH_LABEL,
  defaultCalendarSettings,
  MAX_CALENDAR_YEAR,
  MIN_CALENDAR_YEAR,
  MONTH_ALIGNS,
  MONTH_PLACEMENTS,
} from "@sammelband/shared";
import { z } from "zod";
import type { Album as AlbumRow } from "../db/schema";

// Album rows as the API sends them: `kind` checked, a calendar's settings
// read from their JSON. Every album row that leaves a service goes through
// toAlbum().

const calendarColor = z.string().regex(CALENDAR_COLOR);

export const monthLabelSchema = z
  .object({
    show: z.enum(["number_name", "number", "name"]),
    number: z.enum(["plain", "padded"]),
    name: z.enum(["long", "short"]),
    uppercase: z.boolean(),
    font: z.enum(["sans", "serif"]),
    bold: z.boolean(),
    year: z.boolean(),
    placement: z.enum(MONTH_PLACEMENTS),
    align: z.enum(MONTH_ALIGNS),
  })
  .strict();

/** A calendar's settings, as the API takes them and the database keeps them. */
export const calendarSettingsSchema = z
  .object({
    startMonth: z.number().int().min(1).max(12),
    startYear: z.number().int().min(MIN_CALENDAR_YEAR).max(MAX_CALENDAR_YEAR),
    locale: z.enum(CALENDAR_LOCALES),
    label: monthLabelSchema,
    color: calendarColor.nullable(),
    monthColors: z.array(calendarColor.nullable()).length(CALENDAR_MONTHS),
  })
  .strict();

/** An album row with its calendar settings read (and the tenant id it carries). */
export type Album = ApiAlbum & { tenant_id: string };

function kindOf(kind: string): AlbumKind {
  return (ALBUM_KINDS as readonly string[]).includes(kind) ? (kind as AlbumKind) : "book";
}

/**
 * Stored settings, field by field: a field that no longer reads (or one
 * added later) takes its default, so a calendar always has settings.
 */
export function parseCalendar(json: string | null): CalendarSettings {
  const fallback = defaultCalendarSettings("de-AT");
  let raw: unknown = null;
  try {
    raw = json ? JSON.parse(json) : null;
  } catch {
    // Unreadable: the defaults.
  }
  const record = (v: unknown): Record<string, unknown> =>
    v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const fields = <T extends object>(
    shape: Record<string, z.ZodType>,
    value: unknown,
    defaults: T,
  ) => {
    const given = record(value);
    const out: Record<string, unknown> = { ...(defaults as Record<string, unknown>) };
    for (const [key, schema] of Object.entries(shape)) {
      const parsed = schema.safeParse(given[key]);
      if (parsed.success) out[key] = parsed.data;
    }
    return out as T;
  };
  const { label: _, ...top } = calendarSettingsSchema.shape;
  const settings = fields(top, raw, fallback);
  return {
    ...settings,
    label: fields(monthLabelSchema.shape, record(raw).label, DEFAULT_MONTH_LABEL),
  };
}

export function toAlbum(row: AlbumRow): Album {
  const kind = kindOf(row.kind);
  return { ...row, kind, calendar: kind === "calendar" ? parseCalendar(row.calendar) : null };
}
