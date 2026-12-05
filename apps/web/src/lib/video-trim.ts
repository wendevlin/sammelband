import type { VideoTrim } from "@sammelband/shared";

// Trimming a video (editor/video-trim-dialog.svelte): the part kept, in ms of
// the original. The server cuts it (video.service.ts `trimVideo`) with the
// same limits.

/** Shortest part that can be kept. */
export const MIN_TRIM_MS = 500;
/** A cut this close to the start or end counts as none there. */
export const TRIM_SLACK_MS = 50;

/** Move one end of `trim` to `ms`, keeping it inside the video and at least MIN_TRIM_MS long. */
export function moveCut(
  trim: VideoTrim,
  side: "start" | "end",
  ms: number,
  durationMs: number,
): VideoTrim {
  const min = Math.min(MIN_TRIM_MS, durationMs);
  if (side === "start") {
    return { ...trim, start_ms: Math.round(clamp(ms, 0, trim.end_ms - min)) };
  }
  return { ...trim, end_ms: Math.round(clamp(ms, trim.start_ms + min, durationMs)) };
}

/** Whether `trim` keeps the whole video, i.e. there is nothing to cut. */
export function keepsAll(trim: VideoTrim, durationMs: number): boolean {
  return trim.start_ms <= TRIM_SLACK_MS && trim.end_ms >= durationMs - TRIM_SLACK_MS;
}

/** A position for trimming, to the tenth of a second: "1:02.3". */
export function formatCut(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = ((tenths % 600) / 10).toFixed(1).padStart(4, "0");
  return `${minutes}:${seconds}`;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
