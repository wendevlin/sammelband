import {
  CALENDAR_MONTHS,
  type CalendarSettings,
  calendarYears,
  type ExportProfileSpec,
  type ExportWarning,
  isLightColor,
  type MonthAlign,
  type MonthPlacement,
  monthColor,
  monthLabelParts,
} from "@sammelband/shared";
import { placeTree, type Rect, solveFor, type Tree, treesOf } from "./collage";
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
//     collage (collage.ts) and the month at the bottom of the page, labelled
//     as the calendar's settings say (number and/or name, the year, the
//     font), left, in the middle or right. Where it goes is the label's
//     `placement`:
//     - "strip": in a strip below the photos (where days could go later);
//     - "slim": in a slim strip, the label smaller, for more photo;
//     - "tile": in a tile of its own in the collage, which fills the page:
//       at the bottom, in the corner the label is aligned to.
//     A month's colour (its own or the calendar's) fills its strip or tile,
//     and the label is dark or white on it, whichever reads. A month
//     without photos is only the label (a tile: the whole page), with a
//     warning.
//
// Edge to edge (print shop, screen) the collage runs into the bleed at the
// top and sides (with a tile, all round); for home printers it keeps the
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
/** How much of the page a month's tile should take, about. */
const TILE_SHARE = 0.08;
/** The shapes (width / height) a tile may take besides the one that fits the photos exactly. */
const TILE_SHAPES = [1.2, 2.5, 5];

/**
 * Which edges of the whole each leaf of a tree touches, whatever the tiles'
 * shapes: the bottom if it is in the last child of every stack above it, the
 * left (right) if in the first (last) child of every row above it.
 */
const edgeCache = new Map<Tree, { bottom: boolean; left: boolean; right: boolean }[]>();
function leafEdges(tree: Tree) {
  const known = edgeCache.get(tree);
  if (known) return known;
  const out: { bottom: boolean; left: boolean; right: boolean }[] = [];
  const walk = (t: Tree, bottom: boolean, left: boolean, right: boolean) => {
    if ("leaf" in t) {
      out[t.leaf] = { bottom, left, right };
      return;
    }
    const last = t.children.length - 1;
    t.children.forEach((c, i) => {
      if (t.dir === "v") walk(c, bottom && i === last, left, right);
      else walk(c, bottom, left && i === 0, right && i === last);
    });
  };
  walk(tree, true, true, true);
  edgeCache.set(tree, out);
  return out;
}

/** The strip at the bottom of a month's page, in pt: about an eighth of the page. */
export function stripHeight(g: Geometry): number {
  const landscape = g.width > g.height;
  return g.height * (landscape ? 0.16 : 0.13);
}

/**
 * Where a month's photos and label go: the collage's frame and the label's
 * size. In a strip, also the space the label goes in (`top` to `bottom`,
 * `left` to `right`) and the strip's area (`band`, filled with the month's
 * colour). A tile's place comes from its collage.
 */
export type MonthArea = {
  frame: Rect;
  size: number;
  tile: boolean;
  top: number;
  bottom: number;
  left: number;
  right: number;
  band: Rect;
  radii: Radii;
};

export function monthArea(g: Geometry, placement: MonthPlacement, colored = false): MonthArea {
  const safe = safeArea(g);
  const strip = stripHeight(g);
  // The label's size in the strip; the other placements go from it.
  const stripSize = Math.min(strip * 0.34, g.width * 0.075);
  const page: Rect = {
    x: -g.bleed,
    y: -g.bleed,
    w: g.width + 2 * g.bleed,
    h: g.height + 2 * g.bleed,
  };
  if (placement === "tile") {
    const frame = g.edgeToEdge ? page : { x: g.x, y: g.y, w: g.w, h: g.h };
    return {
      frame,
      size: stripSize,
      tile: true,
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      band: frame,
      radii: [0, 0, 0, 0],
    };
  }
  const size = placement === "slim" ? stripSize * 0.8 : stripSize;
  if (g.edgeToEdge) {
    // The strip runs into the bleed; the label keeps the safe distance.
    let top = g.height - strip;
    let bottom = g.height;
    let stripTop = top;
    if (placement === "slim") {
      bottom = safe.bottom;
      top = bottom - size * 1.25;
      stripTop = top - size * (colored ? 0.6 : 0.35);
    }
    return {
      frame: { ...page, h: stripTop + g.bleed },
      size,
      tile: false,
      top,
      bottom,
      left: safe.left,
      right: safe.right,
      band: { ...page, y: stripTop, h: g.height + g.bleed - stripTop },
      radii: [0, 0, 0, 0],
    };
  }
  // Within the margins: the strip below the photos, as wide as they are (a
  // slim one in the bottom margin, down to the safe distance).
  const bottom = placement === "slim" ? safe.bottom : g.y + g.h;
  const height = size * (placement === "slim" ? 1.7 : 1.25 + 0.6);
  // A strip keeps about its share of the page; a slim one only what its label needs.
  const top =
    placement === "slim" ? bottom - height : Math.min(bottom - height, g.height - strip + g.gap);
  const inset = colored ? size * 0.6 : 0;
  const r = 3 * g.scale;
  return {
    frame: { x: g.x, y: g.y, w: g.w, h: top - g.gap - g.y },
    size,
    tile: false,
    top,
    bottom,
    left: g.x + inset,
    right: g.x + g.w - inset,
    band: { x: g.x, y: top, w: g.w, h: bottom - top },
    radii: [r, r, 12 * g.scale, 12 * g.scale],
  };
}

const labelFont = (font: "sans" | "serif", bold: boolean): FontKey =>
  font === "serif" ? (bold ? "headingBold" : "heading") : bold ? "bodyBold" : "body";

/** The label's colours: dark or white on a month's colour, else as in the app. */
function inks(fill: string | null) {
  if (!fill) return { ink: COLORS.text, accent: COLORS.primary, year: COLORS.muted };
  const ink = isLightColor(fill) ? COLORS.text : COLORS.white;
  return { ink, accent: ink, year: ink };
}

export function layoutCalendar(input: CalendarLayoutInput, measure: Measure): Layout {
  const { profile, settings } = input;
  const g = geometry(profile);
  const photoSizes = new Map<string, { w: number; h: number }>();
  const warnings: ExportWarning[] = [];
  const { placement, align } = settings.label;
  const outerRadius = 12 * g.scale;
  const innerRadius = 3 * g.scale;
  const safe = safeArea(g);
  let cropped = 0;
  let empty = 0;
  let leftOut = 0;

  const radiiIn = (frame: Rect, r: Rect): Radii => {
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

  /** How even and how large the photos of a collage are (lower is better). */
  const photoCost = (rects: Rect[], frame: Rect) => {
    const shortSide = Math.min(frame.w, frame.h);
    const areas = rects.map((r) => Math.log(r.w * r.h));
    const mean = areas.reduce((a, b) => a + b, 0) / areas.length;
    let cost = (0.6 * areas.reduce((s, a) => s + (a - mean) ** 2, 0)) / areas.length;
    for (const r of rects) cost += 8 * Math.max(0, 0.25 - Math.min(r.w, r.h) / shortSide);
    return cost;
  };

  /**
   * The best collage of a month's photos in `frame`. The photos may be
   * cropped a little to fill it; when no arrangement fits that way (say a
   * landscape and a portrait photo on a tall page), they are cropped as much
   * as the best one takes, since a month's photos all go on its one page.
   */
  const collage = (photos: LayoutPhoto[], frame: Rect) => {
    const attempt = (lo: number, hi: number, forced: boolean) => {
      let best: { rects: Rect[]; crop: number; cost: number } | null = null;
      for (const tree of treesOf(photos.length)) {
        const aspectsAt = (x: number) => photos.map((p) => p.ratio * x);
        const x = solveFor(tree, aspectsAt, g.gap, frame.w, frame.h, lo, hi);
        if (x === null) continue;
        const rects = placeTree(tree, aspectsAt(x), g.gap, frame);
        const cost = 6 * Math.log(x) ** 2 + (forced ? 20 : 0) + photoCost(rects, frame);
        if (!best || cost < best.cost) best = { rects, crop: x, cost };
      }
      return best;
    };
    return attempt(1 / MAX_CROP, MAX_CROP, false) ?? attempt(0.01, 100, true);
  };

  /**
   * The month's label: number and/or name at one size (the number in the
   * accent colour next to a name), the year smaller on the same baseline.
   * pdfkit draws a line in one size, so the year is a line of its own.
   * `widthAt(size)` is how wide it is; `boxes` lays it out in a space,
   * aligned as the settings say.
   */
  const monthLabel = (index: number, fill: string | null) => {
    const parts = monthLabelParts(settings, index);
    const font = labelFont(settings.label.font, settings.label.bold);
    const colors = inks(fill);
    const main = [
      parts.number && { text: parts.number, color: parts.name ? colors.accent : colors.ink },
      parts.name && { text: parts.name, color: colors.ink },
    ].filter(Boolean) as { text: string; color: string }[];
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
      return { size, spans, mainWidth: x, yearX, yearSize, width };
    };
    // Widths grow with the size: one measurement gives them all.
    const unit = layoutAt(1).width;
    const line = (spans: LineSpan[], width: number, s: number, h: number): Line => ({
      spans,
      width,
      size: s,
      height: h,
      color: colors.ink,
      indent: 0,
      align: "left",
    });

    /**
     * The label in a space, at `size` or smaller to fit its width: centred
     * from top to bottom, and left, in the middle or right.
     */
    const boxes = (
      space: { top: number; bottom: number; left: number; right: number },
      size: number,
      at: MonthAlign = align,
    ): Box[] => {
      const room = space.right - space.left;
      const s = Math.max(Math.min(size, room / Math.max(unit, 0.01)), 4);
      const choice = layoutAt(s);
      const height = s * 1.25;
      const y = space.top + (space.bottom - space.top - height) / 2;
      const x =
        at === "left"
          ? space.left
          : at === "right"
            ? space.right - choice.width
            : space.left + (room - choice.width) / 2;
      const out: Box[] = [];
      if (main.length > 0) {
        out.push({
          kind: "text",
          x,
          y,
          width: choice.mainWidth,
          line: line(choice.spans, choice.mainWidth, s, height),
        });
      }
      if (parts.year) {
        const yearHeight = choice.yearSize * 1.25;
        // Both lines centre their text in their height: the same baseline
        // needs the smaller line's top a little lower.
        const yearY = y + (height - yearHeight) * 0.78;
        const yearWidth = choice.width - choice.yearX;
        out.push({
          kind: "text",
          x: x + choice.yearX,
          y: yearY,
          width: yearWidth,
          line: line(
            [{ text: parts.year, font, x: 0, color: colors.year }],
            yearWidth,
            choice.yearSize,
            yearHeight,
          ),
        });
      }
      return out;
    };
    return { unit, boxes };
  };

  /** The part of a rectangle inside the safe area, where text may go. */
  const visible = (r: Rect) => ({
    left: Math.max(r.x, safe.left),
    right: Math.min(r.x + r.w, safe.right),
    top: Math.max(r.y, safe.top),
    bottom: Math.min(r.y + r.h, safe.bottom),
  });

  /** The largest label size that fits in a tile, padding included. */
  const sizeInTile = (tile: Rect, unit: number, max: number) => {
    const v = visible(tile);
    // Padding of half the size on every side.
    return Math.min(max, (v.right - v.left) / (unit + 1), (v.bottom - v.top) / (1.25 + 1));
  };

  /** A tile's label: in its safe part, half its size away from the edges. */
  const tileSpace = (tile: Rect, size: number) => {
    const v = visible(tile);
    const pad = size * 0.5;
    return { top: v.top + pad, bottom: v.bottom - pad, left: v.left + pad, right: v.right - pad };
  };

  /**
   * The best collage of a month's photos and its tile in `frame`. The tile
   * goes at the bottom, in the corner the label is aligned to (in the middle:
   * as near the middle as it can), takes about TILE_SHARE of the page and
   * holds the label at its full size if it can. Either the photos fit
   * exactly and the tile takes the shape that's left, or the tile has one
   * of a few shapes and the photos are cropped a little. When nothing fits
   * that way, the tile may go anywhere at the bottom and the photos are
   * cropped as much as it takes.
   */
  const tileCollage = (photos: LayoutPhoto[], frame: Rect, unit: number, size: number) => {
    const n = photos.length;
    const near = (a: number, b: number) => Math.abs(a - b) < 0.5;
    const pageArea = frame.w * frame.h;
    let best: { rects: Rect[]; tile: Rect; crop: number; cost: number } | null = null;
    const attempt = (strict: boolean) => {
      for (const tree of treesOf(n + 1)) {
        const edges = leafEdges(tree);
        for (let k = 0; k <= n; k++) {
          // Only leaves that end up at the bottom (and, strictly, in the
          // corner the label is aligned to) can be the tile: skip the rest
          // before solving, which is most of the work.
          const at = edges[k];
          if (!at?.bottom) continue;
          if (strict && align === "left" && !at.left) continue;
          if (strict && align === "right" && !at.right) continue;
          const variants: {
            aspectsAt: (x: number) => number[];
            lo: number;
            hi: number;
            crops: boolean;
          }[] = [
            {
              aspectsAt: (x) => [
                ...photos.slice(0, k).map((p) => p.ratio),
                x,
                ...photos.slice(k).map((p) => p.ratio),
              ],
              lo: 0.2,
              hi: 10,
              crops: false,
            },
            ...TILE_SHAPES.map((shape) => ({
              aspectsAt: (x: number) => [
                ...photos.slice(0, k).map((p) => p.ratio * x),
                shape,
                ...photos.slice(k).map((p) => p.ratio * x),
              ],
              lo: strict ? 1 / MAX_CROP : 0.01,
              hi: strict ? MAX_CROP : 100,
              crops: true,
            })),
          ];
          for (const v of variants) {
            const x = solveFor(tree, v.aspectsAt, g.gap, frame.w, frame.h, v.lo, v.hi);
            if (x === null) continue;
            const rects = placeTree(tree, v.aspectsAt(x), g.gap, frame);
            const tile = rects[k] as Rect;
            if (!near(tile.y + tile.h, frame.y + frame.h)) continue;
            const atLeft = near(tile.x, frame.x);
            const atRight = near(tile.x + tile.w, frame.x + frame.w);
            let cost = 0;
            if (align === "left" && !atLeft) {
              if (strict) continue;
              cost += 10;
            }
            if (align === "right" && !atRight) {
              if (strict) continue;
              cost += 10;
            }
            if (align === "center") {
              cost += (12 * Math.abs(tile.x + tile.w / 2 - (frame.x + frame.w / 2))) / frame.w;
            }
            const share = (tile.w * tile.h) / pageArea;
            if (strict && share > 0.18) continue;
            cost += 6 * Math.log(share / TILE_SHARE) ** 2;
            const fits = sizeInTile(tile, unit, size);
            if (strict && fits < size * 0.6) continue;
            cost += 10 * (1 - fits / size);
            const crop = v.crops ? x : 1;
            cost += 6 * Math.log(crop) ** 2 + (strict ? 0 : 20);
            if (best && cost >= best.cost) continue;
            const photoRects = rects.filter((_, i) => i !== k);
            cost += photoCost(photoRects, frame);
            if (!best || cost < best.cost) best = { rects: photoRects, tile, crop, cost };
          }
        }
      }
    };
    attempt(true);
    if (!best) attempt(false);
    return best as { rects: Rect[]; tile: Rect; crop: number; cost: number } | null;
  };

  /** A caption on its photo, bottom left, in white on a shade (as in photo books). */
  const caption = (box: PhotoBox, text: string): PhotoBox["caption"] => {
    const size = Math.max(7.5 * g.scale, 7);
    const lineHeight = size * 1.35;
    const pad = 6 * g.scale;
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

  const photoBoxes = (
    photos: LayoutPhoto[],
    placed: { rects: Rect[]; crop: number },
    frame: Rect,
  ): Box[] =>
    photos.map((photo, i) => {
      const r = placed.rects[i] as Rect;
      const box: PhotoBox = {
        kind: "photo",
        id: photo.id,
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        cover: Math.abs(placed.crop - 1) > 0.002,
        radii: radiiIn(frame, r),
        caption: null,
      };
      if (Math.max(placed.crop, 1 / placed.crop) > NOTICEABLE_CROP) cropped++;
      const text = input.captions ? photo.caption?.trim() : "";
      if (text) box.caption = caption(box, text);
      notePhotoSize(photo, Math.max(r.w, r.h * photo.ratio));
      return box;
    });

  const monthPage = (index: number): Page => {
    const all = input.months[index] ?? [];
    const photos = all.slice(0, MAX_MONTH_PHOTOS);
    leftOut += all.length - photos.length;
    if (photos.length === 0) empty++;
    const color = monthColor(settings, index);
    const area = monthArea(g, placement, color !== null);
    const { frame } = area;
    const boxes: Box[] = [];

    if (area.tile) {
      const fill = color ?? COLORS.highlight;
      const label = monthLabel(index, color);
      const placed = photos.length > 0 ? tileCollage(photos, frame, label.unit, area.size) : null;
      // No collage at all (it would take extreme shapes): say so.
      if (photos.length > 0 && !placed) leftOut += photos.length;
      // Without photos (or a collage), the tile is the whole page.
      const tile = placed?.tile ?? frame;
      if (placed) boxes.push(...photoBoxes(photos, placed, frame));
      boxes.push({ kind: "rect", ...tile, fill, radii: radiiIn(frame, tile) });
      const size = placed ? sizeInTile(tile, label.unit, area.size) : area.size * 1.6;
      boxes.push(...label.boxes(tileSpace(tile, size), size));
      return { kind: "content", boxes, number: null };
    }

    const placed = photos.length > 0 ? collage(photos, frame) : null;
    if (photos.length > 0 && !placed) leftOut += photos.length;
    if (placed) boxes.push(...photoBoxes(photos, placed, frame));
    if (color) boxes.push({ kind: "rect", ...area.band, fill: color, radii: area.radii });
    boxes.push(...monthLabel(index, color).boxes(area, area.size));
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
