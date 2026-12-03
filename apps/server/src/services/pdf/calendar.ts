import {
  CALENDAR_MONTHS,
  type CalendarSettings,
  calendarYears,
  type ExportProfileSpec,
  type ExportWarning,
  monthLabelParts,
} from "@sammelband/shared";
import { placeTree, type Rect, solveFor, treesOf } from "./collage";
import {
  type Box,
  type Geometry,
  geometry,
  type Layout,
  type LayoutPhoto,
  type Page,
  type PhotoBox,
  type Radii,
  safeArea,
} from "./layout";
import { breakLines, type Line, type LineSpan, type Measure } from "./text";
import { COLORS, type FontKey } from "./theme";

// The calendar layout: a front and one page per month, always 13 pages. Pure
// like layout.ts (text widths from `measure`), and drawn by the same renderer.
//
//  1. The front: the cover photo edge to edge with the title and, below it,
//     the year ("2027", or "2027/28" when the calendar runs into the next).
//  2. The months, in order from the start month: the month's photos as a
//     collage (collage.ts) above a strip at the bottom of the page that holds
//     the month, labelled as the calendar's settings say (number and/or name,
//     the year, the font). Days aren't printed yet; the strip is where they
//     will go. A month without photos is only the strip (and a warning).
//
// Edge to edge (print shop, screen) the collage runs into the bleed at the
// top and sides and stops at the strip; for home printers it keeps the
// margins. Like the photo book, collages have rounded corners, except where
// they meet the edge of the page or the strip.

export type CalendarLayoutInput = {
  title: string;
  cover: LayoutPhoto | null;
  settings: CalendarSettings;
  /** The photos of each month, in order (12 lists). */
  months: LayoutPhoto[][];
  profile: ExportProfileSpec;
  captions: boolean;
};

/** Photos on a month's page at most; more are left out (with a warning). */
export const MAX_MONTH_PHOTOS = 6;
/** How much photos may be cropped to fill their collage (besides a photo alone). */
const MAX_CROP = 1.3;
/** Photos cropped more than this get a warning. */
const NOTICEABLE_CROP = 1.2;

/** The strip at the bottom of a month's page, in pt: about an eighth of the page. */
export function stripHeight(g: Geometry): number {
  const landscape = g.width > g.height;
  return g.height * (landscape ? 0.16 : 0.13);
}

const labelFont = (font: "sans" | "serif", bold: boolean): FontKey =>
  font === "serif" ? (bold ? "headingBold" : "heading") : bold ? "bodyBold" : "body";

export function layoutCalendar(input: CalendarLayoutInput, measure: Measure): Layout {
  const { profile, settings } = input;
  const g = geometry(profile);
  const photoSizes = new Map<string, { w: number; h: number }>();
  const warnings: ExportWarning[] = [];
  const strip = stripHeight(g);
  const stripTop = g.height - strip;
  const outerRadius = 12 * g.scale;
  const innerRadius = 3 * g.scale;
  let cropped = 0;
  let empty = 0;
  let leftOut = 0;

  /** Where a month's collage goes: above the strip, into the bleed edge to edge. */
  const frame: Rect = g.edgeToEdge
    ? { x: -g.bleed, y: -g.bleed, w: g.width + 2 * g.bleed, h: stripTop + g.bleed }
    : { x: g.x, y: g.y, w: g.w, h: stripTop - g.y };

  const radiiOf = (r: Rect): Radii => {
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    const left = near(r.x, frame.x);
    const right = near(r.x + r.w, frame.x + frame.w);
    const top = near(r.y, frame.y);
    const bottom = near(r.y + r.h, frame.y + frame.h);
    const corner = (vertical: boolean, horizontal: boolean) => {
      if (g.edgeToEdge) return vertical || horizontal ? 0 : innerRadius;
      return vertical && horizontal ? outerRadius : innerRadius;
    };
    return [corner(top, left), corner(top, right), corner(bottom, right), corner(bottom, left)];
  };

  const notePhotoSize = (photo: LayoutPhoto, drawnW: number) => {
    const known = photoSizes.get(photo.id);
    if (!known || known.w < drawnW) {
      photoSizes.set(photo.id, { w: drawnW, h: drawnW / photo.ratio });
    }
  };

  /**
   * The best collage of a month's photos in the frame. The photos may be
   * cropped a little to fill it; when no arrangement fits that way (say a
   * landscape and a portrait photo on a tall page), they are cropped as much
   * as the best one takes, since a month's photos all go on its one page.
   */
  const collage = (photos: LayoutPhoto[]) => {
    const shortSide = Math.min(frame.w, frame.h);
    const attempt = (lo: number, hi: number, forced: boolean) => {
      let best: { rects: Rect[]; crop: number; cost: number } | null = null;
      for (const tree of treesOf(photos.length)) {
        const aspectsAt = (x: number) => photos.map((p) => p.ratio * x);
        const x = solveFor(tree, aspectsAt, g.gap, frame.w, frame.h, lo, hi);
        if (x === null) continue;
        const rects = placeTree(tree, aspectsAt(x), g.gap, frame);
        const areas = rects.map((r) => Math.log(r.w * r.h));
        const mean = areas.reduce((a, b) => a + b, 0) / areas.length;
        let cost = 6 * Math.log(x) ** 2 + (forced ? 20 : 0);
        cost += (0.6 * areas.reduce((s, a) => s + (a - mean) ** 2, 0)) / areas.length;
        for (const r of rects) cost += 8 * Math.max(0, 0.25 - Math.min(r.w, r.h) / shortSide);
        if (!best || cost < best.cost) best = { rects, crop: x, cost };
      }
      return best;
    };
    return attempt(1 / MAX_CROP, MAX_CROP, false) ?? attempt(0.01, 100, true);
  };

  /**
   * The month's label, centred in the strip: number and/or name at one size
   * (the number in the accent colour next to a name), the year smaller on
   * the same baseline. pdfkit draws a line in one size, so the year is a
   * line of its own. The label shrinks until it fits between the margins.
   */
  const label = (index: number): Box[] => {
    const parts = monthLabelParts(settings, index);
    const font = labelFont(settings.label.font, settings.label.bold);
    const main = [
      parts.number && { text: parts.number, color: parts.name ? COLORS.primary : COLORS.text },
      parts.name && { text: parts.name, color: COLORS.text },
    ].filter(Boolean) as { text: string; color: string }[];
    const safe = safeArea(g);
    const room = safe.right - safe.left;
    const layoutAt = (size: number) => {
      const spans: LineSpan[] = [];
      let x = 0;
      for (const [i, piece] of main.entries()) {
        if (i > 0) x += size * 0.4;
        spans.push({ text: piece.text, font, x, color: piece.color });
        x += measure(piece.text, font, size);
      }
      const yearSize = size * 0.6;
      const yearX = main.length > 0 ? x + size * 0.45 : 0;
      const width = parts.year ? yearX + measure(parts.year, font, yearSize) : x;
      return { spans, mainWidth: x, yearX, yearSize, width };
    };
    let size = Math.min(strip * 0.34, g.width * 0.075);
    let at = layoutAt(size);
    while (at.width > room && size > 8) {
      size *= 0.94;
      at = layoutAt(size);
    }
    const height = size * 1.25;
    const x = (g.width - at.width) / 2;
    const y = stripTop + (strip - height) / 2;
    const line = (spans: LineSpan[], width: number, s: number, h: number): Line => ({
      spans,
      width,
      size: s,
      height: h,
      color: COLORS.text,
      indent: 0,
      align: "left",
    });
    const boxes: Box[] = [];
    if (main.length > 0) {
      boxes.push({
        kind: "text",
        x,
        y,
        width: at.mainWidth,
        line: line(at.spans, at.mainWidth, size, height),
      });
    }
    if (parts.year) {
      const yearHeight = at.yearSize * 1.25;
      // Both lines centre their text in their height: the same baseline
      // needs the smaller line's top a little lower.
      const yearY = y + (height - yearHeight) * 0.78;
      const yearWidth = at.width - at.yearX;
      boxes.push({
        kind: "text",
        x: x + at.yearX,
        y: yearY,
        width: yearWidth,
        line: line(
          [{ text: parts.year, font, x: 0, color: COLORS.muted }],
          yearWidth,
          at.yearSize,
          yearHeight,
        ),
      });
    }
    return boxes;
  };

  /** A caption on its photo, bottom left, in white on a shade (as in photo books). */
  const caption = (box: PhotoBox, text: string): PhotoBox["caption"] => {
    const size = Math.max(7.5 * g.scale, 7);
    const lineHeight = size * 1.35;
    const pad = 6 * g.scale;
    const safe = safeArea(g);
    const left = Math.max(box.x, safe.left) + pad;
    const right = Math.min(box.x + box.w, safe.right) - pad;
    const bottom = Math.min(box.y + box.h, safe.bottom) - pad;
    if (right - left < 48) return null;
    const lines = breakLines(
      {
        spans: [{ text, font: "bodyItalic" }],
        size,
        lineHeight,
        color: COLORS.white,
        spaceBefore: 0,
      },
      right - left,
      measure,
      2,
    );
    const y = bottom - lines.length * lineHeight;
    if (y < box.y + pad) return null;
    return { x: left, y, lines };
  };

  const monthPage = (index: number): Page => {
    const all = input.months[index] ?? [];
    const photos = all.slice(0, MAX_MONTH_PHOTOS);
    leftOut += all.length - photos.length;
    const boxes: Box[] = [];
    const placed = photos.length > 0 ? collage(photos) : null;
    if (photos.length === 0) empty++;
    if (placed) {
      photos.forEach((photo, i) => {
        const r = placed.rects[i] as Rect;
        const box: PhotoBox = {
          kind: "photo",
          id: photo.id,
          x: r.x,
          y: r.y,
          w: r.w,
          h: r.h,
          cover: Math.abs(placed.crop - 1) > 0.002,
          radii: radiiOf(r),
          caption: null,
        };
        if (Math.max(placed.crop, 1 / placed.crop) > NOTICEABLE_CROP) cropped++;
        const text = input.captions ? photo.caption?.trim() : "";
        if (text) box.caption = caption(box, text);
        boxes.push(box);
        notePhotoSize(photo, Math.max(r.w, r.h * photo.ratio));
      });
    }
    boxes.push(...label(index));
    return { kind: "content", boxes, number: null };
  };

  const front = (): Page => {
    const size = Math.max(38 * g.scale, 26);
    const color = input.cover ? COLORS.white : COLORS.text;
    const align = input.cover ? "left" : "center";
    const title = breakLines(
      {
        spans: [{ text: input.title, font: "heading" }],
        size,
        lineHeight: size * 1.16,
        color,
        spaceBefore: 0,
        align,
      },
      g.w,
      measure,
      4,
    );
    const yearSize = size * 0.6;
    const years = breakLines(
      {
        spans: [{ text: calendarYears(settings), font: "heading" }],
        size: yearSize,
        lineHeight: yearSize * 1.5,
        color,
        spaceBefore: 0,
        align,
      },
      g.w,
      measure,
      1,
    );
    if (input.cover) {
      const w = g.width + 2 * g.bleed;
      const h = g.height + 2 * g.bleed;
      const ratio = input.cover.ratio;
      notePhotoSize(input.cover, ratio > w / h ? h * ratio : w);
    }
    return { kind: "cover", photo: input.cover, title: [...title, ...years] };
  };

  const pages: Page[] = [front()];
  for (let i = 0; i < CALENDAR_MONTHS; i++) pages.push(monthPage(i));
  if (empty > 0) warnings.push({ code: "empty_months", params: { count: empty } });
  if (leftOut > 0) warnings.push({ code: "photos_left_out", params: { count: leftOut } });
  if (cropped > 0) warnings.push({ code: "photos_cropped", params: { count: cropped } });
  return { geometry: g, pages, cover: null, photoSizes, warnings };
}
