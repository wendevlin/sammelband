import {
  ALBUM_KINDS,
  type AlbumKind,
  type Album as ApiAlbum,
  CALENDAR_LOCALES,
  type CalendarSettings,
  DEFAULT_MONTH_LABEL,
  defaultCalendarSettings,
  MAX_CALENDAR_YEAR,
  MIN_CALENDAR_YEAR,
  MONTH_PLACEMENTS,
} from "@sammelband/shared";
import { z } from "zod";
import type { Album as AlbumRow } from "../db/schema";

// Album rows as the API sends them: `kind` checked, a calendar's settings
// read from their JSON. Every album row that leaves a service goes through
// toAlbum().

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
  })
  .strict();

/** A calendar's settings, as the API takes them and the database keeps them. */
export const calendarSettingsSchema = z
  .object({
    startMonth: z.number().int().min(1).max(12),
    startYear: z.number().int().min(MIN_CALENDAR_YEAR).max(MAX_CALENDAR_YEAR),
    locale: z.enum(CALENDAR_LOCALES),
    label: monthLabelSchema,
  })
  .strict();

/** An album row with its calendar settings read (and the tenant id it carries). */
export type Album = ApiAlbum & { tenant_id: string };

function kindOf(kind: string): AlbumKind {
  return (ALBUM_KINDS as readonly string[]).includes(kind) ? (kind as AlbumKind) : "book";
}

/**
 * Stored settings; settings that no longer read (or label fields added
 * later) fall back to the defaults, so a calendar always has some.
 */
export function parseCalendar(json: string | null): CalendarSettings {
  const fallback = defaultCalendarSettings("de-AT");
  if (!json) return fallback;
  try {
    const raw = JSON.parse(json);
    const merged = { ...fallback, ...raw, label: { ...DEFAULT_MONTH_LABEL, ...raw?.label } };
    const parsed = calendarSettingsSchema.safeParse(merged);
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export function toAlbum(row: AlbumRow): Album {
  const kind = kindOf(row.kind);
  return { ...row, kind, calendar: kind === "calendar" ? parseCalendar(row.calendar) : null };
}
