import { describe, expect, test } from "bun:test";
import {
  CALENDAR_LOCALES,
  type CalendarSettings,
  calendarMonth,
  calendarProfileSpec,
  calendarYears,
  DEFAULT_MONTH_LABEL,
  defaultCalendarSettings,
  monthLabel,
} from "@sammelband/shared";
import { db } from "../src/db/client";
import { parseCalendar } from "../src/lib/albums";
import { exportProfileSpecSchema } from "../src/lib/export-profile-schema";
import * as albumService from "../src/services/album.service";
import * as exportService from "../src/services/export.service";
import * as profileService from "../src/services/export-profile.service";
import * as imageService from "../src/services/image.service";
import {
  type CalendarLayoutInput,
  layoutCalendar,
  monthArea,
  stripHeight,
} from "../src/services/pdf/calendar";
import { geometry, type LayoutPhoto } from "../src/services/pdf/layout";
import * as sectionService from "../src/services/section.service";
import * as tenantService from "../src/services/tenant.service";
import { createUser, inTenant, png } from "./helpers";

const settings = (patch: Partial<CalendarSettings> = {}): CalendarSettings => ({
  startMonth: 1,
  startYear: 2027,
  locale: "de-AT",
  label: { ...DEFAULT_MONTH_LABEL },
  ...patch,
});

async function calendar(calendarSettings = settings()) {
  const user = await createUser();
  const album = await albumService.createAlbum({
    title: "Family 2027",
    folderId: null,
    createdBy: user.id,
    kind: "calendar",
    calendar: calendarSettings,
  });
  return { user, album };
}

describe("calendar months", () => {
  test("follow the start month into the next year", () => {
    const s = settings({ startMonth: 9, startYear: 2027 });
    expect(calendarMonth(s, 0)).toEqual({ month: 9, year: 2027 });
    expect(calendarMonth(s, 3)).toEqual({ month: 12, year: 2027 });
    expect(calendarMonth(s, 4)).toEqual({ month: 1, year: 2028 });
    expect(calendarMonth(s, 11)).toEqual({ month: 8, year: 2028 });
    expect(calendarYears(s)).toBe("2027/28");
    expect(calendarYears(settings())).toBe("2027");
  });

  test("are labelled in Austrian German, German and English", () => {
    expect(monthLabel(settings(), 0)).toBe("Jänner");
    expect(monthLabel(settings({ locale: "de-DE" }), 0)).toBe("Januar");
    expect(monthLabel(settings({ locale: "en" }), 0)).toBe("January");
    const label = (patch: Partial<CalendarSettings["label"]>, index = 0) =>
      monthLabel(settings({ label: { ...DEFAULT_MONTH_LABEL, ...patch } }), index);
    expect(label({ show: "number_name" })).toBe("01 Jänner");
    expect(label({ show: "number", number: "plain" }, 2)).toBe("3");
    expect(label({ name: "short", uppercase: true })).toBe("JÄN");
    expect(label({ show: "number_name", number: "plain", year: true }, 11)).toBe(
      "12 Dezember 2027",
    );
    for (const locale of CALENDAR_LOCALES) {
      for (let i = 0; i < 12; i++) expect(monthLabel(settings({ locale }), i)).not.toBe("");
    }
  });

  test("start next year from September on", () => {
    expect(defaultCalendarSettings("en", new Date(2026, 11, 3)).startYear).toBe(2027);
    expect(defaultCalendarSettings("en", new Date(2026, 2, 1)).startYear).toBe(2026);
  });

  test("settings that no longer read fall back to defaults", () => {
    expect(parseCalendar("not json").locale).toBe("de-AT");
    const old = parseCalendar(JSON.stringify({ startMonth: 3, startYear: 2030, locale: "en" }));
    expect(old).toMatchObject({ startMonth: 3, startYear: 2030, locale: "en" });
    expect(old.label).toEqual(DEFAULT_MONTH_LABEL);
  });
});

describe("calendar albums", () => {
  test(
    "come with twelve months that can't be added, removed or moved",
    inTenant(async () => {
      const { album } = await calendar();
      expect(album).toMatchObject({ kind: "calendar", calendar: settings() });
      const sections = await sectionService.listSections(album.id);
      expect(sections).toHaveLength(12);
      expect(sections.map((s) => s.sort_order)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

      await expect(sectionService.createSection({ albumId: album.id })).rejects.toThrow(
        "twelve months",
      );
      await expect(sectionService.deleteSection(sections[0]?.id ?? "")).rejects.toThrow(
        "twelve months",
      );
      await expect(
        sectionService.reorderSections(album.id, [{ id: sections[0]?.id ?? "", sortOrder: 99 }]),
      ).rejects.toThrow("twelve months");
      expect(await sectionService.listSections(album.id)).toHaveLength(12);
    }),
  );

  test(
    "photo books stay as they were",
    inTenant(async () => {
      const user = await createUser();
      const album = await albumService.createAlbum({
        title: "Book",
        folderId: null,
        createdBy: user.id,
      });
      expect(album).toMatchObject({ kind: "book", calendar: null });
      expect(await sectionService.listSections(album.id)).toHaveLength(0);
      await expect(albumService.updateAlbum(album.id, { calendar: settings() })).rejects.toThrow(
        "isn't a calendar",
      );
    }),
  );

  test(
    "change their settings",
    inTenant(async () => {
      const { album } = await calendar();
      const changed = settings({
        startMonth: 4,
        locale: "en",
        label: { ...DEFAULT_MONTH_LABEL, show: "number", bold: true },
      });
      const updated = await albumService.updateAlbum(album.id, { calendar: changed });
      expect(updated.calendar).toEqual(changed);
      expect((await albumService.getAlbumDetail(album.short_id)).album.calendar).toEqual(changed);
    }),
  );

  test(
    "export only with calendar profiles, as 13 pages",
    inTenant(async () => {
      await tenantService.updateCurrentTenant({ pdfExportEnabled: true });
      const { user, album } = await calendar();
      const [january, , march] = await sectionService.listSections(album.id);
      await imageService.uploadPhoto(png([200, 0, 0], "a.png", 60, 40), january?.id ?? "", user.id);
      await imageService.uploadPhoto(png([0, 0, 200], "b.png", 30, 40), march?.id ?? "", user.id);

      await expect(
        exportService.createExport(album.id, user.id, { profileId: "print:a4", captions: true }),
      ).rejects.toThrow("another kind of album");

      const queued = await exportService.createExport(album.id, user.id, {
        profileId: "calendar-print:a3",
        captions: true,
        albumLink: true,
      });
      expect(queued.options.album_link).toBe(false);
      await exportService.exportsIdle();
      const [done] = await exportService.listExports(album.id);
      expect(done).toMatchObject({ status: "done", page_count: 13 });
      expect(done?.warnings).toContainEqual({ code: "empty_months", params: { count: 10 } });

      // And photo books not with calendar profiles.
      const book = await albumService.createAlbum({
        title: "Book",
        folderId: null,
        createdBy: user.id,
      });
      const section = await sectionService.createSection({ albumId: book.id });
      await imageService.uploadPhoto(png([0, 200, 0], "c.png", 30, 40), section.id, user.id);
      await expect(
        exportService.createExport(book.id, user.id, {
          profileId: "calendar-print:a4",
          captions: true,
        }),
      ).rejects.toThrow("another kind of album");
      const rows = await db.selectFrom("album_exports").select("id").execute();
      expect(rows).toHaveLength(1);
    }),
  );
});

describe("calendar profiles", () => {
  test(
    "are switched per purpose apart from photo book profiles",
    inTenant(async () => {
      await tenantService.updateCurrentTenant({ pdfExportEnabled: true });
      await profileService.setPurposeEnabled("print", false, "calendar");
      const enabled = new Map((await profileService.listProfiles()).map((p) => [p.id, p.enabled]));
      expect(enabled.get("calendar-print:a4")).toBe(false);
      expect(enabled.get("calendar-home:a4")).toBe(true);
      expect(enabled.get("print:a4")).toBe(true);
      await profileService.setPurposeEnabled("print", true, "calendar");
      expect((await profileService.usableProfile("calendar-print:a4")).spec.kind).toBe("calendar");
    }),
  );

  test("own ones must have single pages and their front", () => {
    const spec = calendarProfileSpec("a4", "print");
    expect(exportProfileSpecSchema.safeParse(spec).success).toBe(true);
    expect(exportProfileSpecSchema.safeParse({ ...spec, layout: "spread" }).success).toBe(false);
    expect(exportProfileSpecSchema.safeParse({ ...spec, cover: { mode: "none" } }).success).toBe(
      false,
    );
    // Profiles from before calendars are for photo books.
    const { kind: _, ...old } = spec;
    expect(exportProfileSpecSchema.parse({ ...old, layout: "single" }).kind).toBe("book");
  });
});

describe("calendar layout", () => {
  const measure = (text: string, _font: string, size: number) => text.length * size * 0.5;
  let n = 0;
  const photos = (ratios: number[]): LayoutPhoto[] =>
    ratios.map((ratio) => ({ id: `p${n++}`, ratio, caption: null }));
  const input = (patch: Partial<CalendarLayoutInput> = {}): CalendarLayoutInput => ({
    title: "Family",
    cover: null,
    settings: settings(),
    months: Array.from({ length: 12 }, (_, i) => (i % 3 === 0 ? [] : photos([1.5, 0.75]))),
    profile: calendarProfileSpec("a4", "home"),
    captions: false,
    ...patch,
  });

  test("is a front with the year and twelve months, the month at the bottom", () => {
    const layout = layoutCalendar(input(), measure);
    expect(layout.pages).toHaveLength(13);
    const [front, ...months] = layout.pages;
    expect(front?.kind).toBe("cover");
    if (front?.kind === "cover") {
      const text = front.title.map((l) => l.spans.map((s) => s.text).join(" "));
      expect(text).toContain("2027");
    }
    const g = geometry(calendarProfileSpec("a4", "home"));
    const stripTop = g.height - stripHeight(g);
    months.forEach((page, i) => {
      if (page.kind !== "content") throw new Error("not a month page");
      const texts = page.boxes.filter((b) => b.kind === "text");
      expect(texts.map((b) => b.line.spans.map((s) => s.text).join(""))).toEqual([
        monthLabel(settings(), i),
      ]);
      for (const t of texts) expect(t.y).toBeGreaterThanOrEqual(stripTop);
      for (const b of page.boxes) {
        if (b.kind === "photo") expect(b.y + b.h).toBeLessThanOrEqual(stripTop + 0.01);
      }
    });
    expect(layout.warnings).toContainEqual({ code: "empty_months", params: { count: 4 } });
  });

  test("puts every month's photos on its page, cropped more when nothing else fits", () => {
    // A landscape and a portrait photo don't fill a tall page without cropping.
    for (const ratios of [[1.5, 0.8], [0.8, 1.5, 0.8], [3, 3], [0.3]]) {
      const layout = layoutCalendar(
        input({ months: Array.from({ length: 12 }, () => photos(ratios)) }),
        measure,
      );
      for (const page of layout.pages.slice(1)) {
        if (page.kind !== "content") throw new Error("not a month page");
        expect(page.boxes.filter((b) => b.kind === "photo")).toHaveLength(ratios.length);
      }
    }
  });

  test("leaves out photos past six a month and keeps labels inside the page", () => {
    const months = Array.from({ length: 12 }, () => photos([1.5, 1.5, 0.67, 1, 1.33, 1.5, 0.75]));
    for (const profile of [
      calendarProfileSpec("a4-landscape", "print"),
      calendarProfileSpec("square-30", "screen"),
    ]) {
      const layout = layoutCalendar(
        input({
          months,
          profile,
          settings: settings({
            label: {
              ...DEFAULT_MONTH_LABEL,
              show: "number_name",
              year: true,
              uppercase: true,
              bold: true,
            },
          }),
        }),
        measure,
      );
      expect(layout.warnings).toContainEqual({ code: "photos_left_out", params: { count: 12 } });
      const g = geometry(profile);
      for (const page of layout.pages.slice(1)) {
        if (page.kind !== "content") throw new Error("not a month page");
        expect(page.boxes.filter((b) => b.kind === "photo")).toHaveLength(6);
        for (const b of page.boxes) {
          if (b.kind !== "text") continue;
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x + b.line.width).toBeLessThanOrEqual(g.width);
        }
      }
    }
  });

  test("leaves the photos more room in a slim strip, and the whole page on them", () => {
    for (const profile of [calendarProfileSpec("a4", "print"), calendarProfileSpec("a4", "home")]) {
      const g = geometry(profile);
      const [strip, slim, overlay] = (["strip", "slim", "overlay"] as const).map((p) =>
        monthArea(g, p),
      );
      if (!strip || !slim || !overlay) throw new Error("no area");
      expect(slim.frame.h).toBeGreaterThan(strip.frame.h);
      expect(overlay.frame.h).toBeGreaterThan(slim.frame.h);
      // The label stays inside the page's safe area and, on the photos, inside them.
      expect(slim.bottom).toBeLessThanOrEqual(g.height - g.safe + 0.01);
      expect(overlay.bottom).toBeLessThanOrEqual(overlay.frame.y + overlay.frame.h);
    }
  });

  test("puts the month on one photo, white and on a shade, when it goes on the photos", () => {
    const label = { ...DEFAULT_MONTH_LABEL, show: "number_name" as const, year: true };
    const layout = layoutCalendar(
      input({
        profile: calendarProfileSpec("a4", "print"),
        settings: settings({ label: { ...label, placement: "overlay" } }),
        months: Array.from({ length: 12 }, (_, i) =>
          i === 0 ? [] : photos([[1.5, 0.75], [0.8, 1.5, 0.8], [1, 1, 1, 1], [0.7]][i % 4] ?? []),
        ),
      }),
      measure,
    );
    const g = geometry(calendarProfileSpec("a4", "print"));
    layout.pages.slice(1).forEach((page, i) => {
      if (page.kind !== "content") throw new Error("not a month page");
      const texts = page.boxes.filter((b) => b.kind === "text");
      const shots = page.boxes.filter((b) => b.kind === "photo");
      expect(texts.length).toBeGreaterThan(0);
      if (i === 0) {
        // No photos: an ordinary label.
        for (const t of texts) expect(t.halo).toBeFalsy();
        return;
      }
      // The photos cover the page into the bleed.
      expect(Math.max(...shots.map((b) => b.y + b.h))).toBeCloseTo(g.height + g.bleed, 3);
      for (const t of texts) expect(t.halo).toBe(true);
      const left = Math.min(...texts.map((t) => t.x));
      const right = Math.max(...texts.map((t) => t.x + t.width));
      const top = Math.min(...texts.map((t) => t.y));
      const bottom = Math.max(...texts.map((t) => t.y + t.line.height));
      const under = shots.filter(
        (b) => b.x <= left && right <= b.x + b.w && b.y <= top && bottom <= b.y + b.h,
      );
      expect(under.length).toBe(1);
      expect(under[0]?.shade).toBeDefined();
    });
  });
});
