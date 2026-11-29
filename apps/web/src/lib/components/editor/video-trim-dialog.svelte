<script lang="ts">
import Pause from "@lucide/svelte/icons/pause";
import Play from "@lucide/svelte/icons/play";
import Undo2 from "@lucide/svelte/icons/undo-2";
import type { Photo, VideoTrim } from "@sammelband/shared";
import { del, post } from "#lib/api.ts";
import { attempt } from "#lib/attempt.ts";
import { Button } from "#lib/components/ui/button/index.ts";
import * as Dialog from "#lib/components/ui/dialog/index.ts";
import { imageUrls } from "#lib/images.ts";
import { m } from "#lib/paraglide/messages.js";
import { cn } from "#lib/utils.ts";
import { formatCut, keepsAll, moveCut } from "#lib/video-trim.ts";

/**
 * Trim a video: move its start and end. Always on the original, so trimming
 * again loses nothing; the server cuts the part kept as a new video and keeps
 * the original with it (video.service.ts `trimVideo`).
 */
let { open = $bindable(false), photo }: { open?: boolean; photo: Photo | null } = $props();

const urls = imageUrls();
let video = $state<HTMLVideoElement | null>(null);
let track = $state<HTMLDivElement | null>(null);
let paused = $state(true);
/** Where the video is, in ms of the original. */
let at = $state(0);
let cut = $state<VideoTrim>({ start_ms: 0, end_ms: 0 });
let busy = $state(false);

const duration = $derived(Number(photo?.source_duration_ms ?? photo?.duration_ms ?? 0));
const playable = $derived(photo?.source_video_filename ?? photo?.video_filename ?? null);

// Start from the stored trim each time the dialog opens.
$effect(() => {
  if (!open || !photo) return;
  const current = photo;
  const length = Number(current.source_duration_ms ?? current.duration_ms ?? 0);
  const stored = current.trim ? { ...current.trim } : { start_ms: 0, end_ms: length };
  cut = stored;
  at = stored.start_ms;
  paused = true;
});

// While playing: follow it smoothly, and stop at the end of the part kept
// (timeupdate comes only a few times a second).
$effect(() => {
  if (paused || !video) return;
  const v = video;
  let frame = requestAnimationFrame(function tick() {
    at = v.currentTime * 1000;
    if (at >= cut.end_ms) {
      v.pause();
      seek(cut.end_ms);
      return;
    }
    frame = requestAnimationFrame(tick);
  });
  return () => cancelAnimationFrame(frame);
});

function seek(ms: number) {
  at = ms;
  if (video) video.currentTime = ms / 1000;
}

function togglePlay() {
  if (!video) return;
  if (!video.paused) {
    video.pause();
    return;
  }
  // From the start of the part kept, unless the video is inside it.
  if (at < cut.start_ms || at >= cut.end_ms - 100) seek(cut.start_ms);
  void video.play();
}

function setCut(side: "start" | "end", ms: number) {
  cut = moveCut(cut, side, ms, duration);
  // Show the frame where it now starts or ends.
  seek(side === "start" ? cut.start_ms : Math.max(cut.start_ms, cut.end_ms - 1));
}

// --- The timeline: drag the ends, or tap it to go to a moment -------------------------

let dragging = $state<"start" | "end" | "seek" | null>(null);

function msAt(e: PointerEvent): number {
  const rect = track?.getBoundingClientRect();
  if (!rect || rect.width === 0) return 0;
  return Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * duration;
}

function startDrag(e: PointerEvent, what: "start" | "end" | "seek") {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  video?.pause();
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  dragging = what;
  moveDrag(e);
}

function moveDrag(e: PointerEvent) {
  if (!dragging) return;
  const ms = msAt(e);
  if (dragging === "seek") seek(ms);
  else setCut(dragging, ms);
}

function endDrag() {
  dragging = null;
}

/** Arrow keys move an end by a tenth of a second, with Shift by a second. */
function nudge(e: KeyboardEvent, side: "start" | "end") {
  const step = e.shiftKey ? 1000 : 100;
  const now = side === "start" ? cut.start_ms : cut.end_ms;
  const to =
    e.key === "ArrowLeft" || e.key === "ArrowDown"
      ? now - step
      : e.key === "ArrowRight" || e.key === "ArrowUp"
        ? now + step
        : e.key === "Home"
          ? 0
          : e.key === "End"
            ? duration
            : null;
  if (to === null) return;
  e.preventDefault();
  video?.pause();
  setCut(side, to);
}

async function save() {
  if (!photo) return;
  const target = photo;
  const before = target.trim;
  const unchanged = before
    ? before.start_ms === cut.start_ms && before.end_ms === cut.end_ms
    : keepsAll(cut, duration);
  if (unchanged) {
    open = false;
    return;
  }
  video?.pause();
  busy = true;
  const ok = keepsAll(cut, duration)
    ? await attempt(() => del(`/photos/${target.id}/edit`), m.video_trim_reset_saved())
    : await attempt(() => post(`/photos/${target.id}/trim`, cut), m.video_trim_saved());
  busy = false;
  if (ok) open = false;
}

const ends = $derived([
  { side: "start" as const, ms: cut.start_ms, label: m.video_trim_start() },
  { side: "end" as const, ms: cut.end_ms, label: m.video_trim_end() },
]);
const pct = (ms: number) => `${duration > 0 ? (ms / duration) * 100 : 0}%`;
const handle =
  "absolute inset-y-0 z-10 flex w-4 cursor-ew-resize touch-none items-center justify-center bg-primary outline-none after:absolute after:-inset-x-2 after:inset-y-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="sm:max-w-2xl">
    <Dialog.Header>
      <Dialog.Title>{m.video_trim()}</Dialog.Title>
      <Dialog.Description class="max-sm:sr-only">{m.video_trim_description()}</Dialog.Description>
    </Dialog.Header>

    {#if photo && playable}
      <!-- svelte-ignore a11y_media_has_caption -->
      <!-- biome-ignore lint/a11y/useMediaCaption: uploads have no caption tracks -->
      <video
        bind:this={video}
        bind:paused
        src={urls.video(playable)}
        poster={urls.src(photo.filename, 1200)}
        playsinline
        preload="auto"
        class="max-h-[55dvh] w-full rounded-lg bg-black"
        onclick={togglePlay}
        onloadedmetadata={() => seek(at)}
      ></video>

      <div class="flex items-center gap-3">
        <Button
          variant="secondary"
          size="icon"
          aria-label={paused ? m.video_trim_play() : m.video_trim_pause()}
          title={paused ? m.video_trim_play() : m.video_trim_pause()}
          onclick={togglePlay}
        >
          {#if paused}
            <Play />
          {:else}
            <Pause />
          {/if}
        </Button>

        <!-- The whole video; the part kept between the two handles, which sit
             outside it (hence the margin) so the very first and last frame show. -->
        <div
          bind:this={track}
          class="relative mx-4 h-11 flex-1 touch-none rounded-md bg-muted select-none"
          role="presentation"
          onpointerdown={(e) => startDrag(e, "seek")}
          onpointermove={moveDrag}
          onpointerup={endDrag}
          onpointercancel={endDrag}
        >
          <div
            class="pointer-events-none absolute inset-y-0 border-y-4 border-primary bg-primary/20"
            style:left={pct(cut.start_ms)}
            style:right="calc(100% - {pct(cut.end_ms)})"
          ></div>
          <div
            class="pointer-events-none absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
            style:left={pct(at)}
            aria-hidden="true"
          ></div>
          {#each ends as h (h.side)}
            <div
              role="slider"
              tabindex="0"
              aria-label={h.label}
              aria-valuemin={0}
              aria-valuemax={Math.round(duration)}
              aria-valuenow={h.ms}
              aria-valuetext={formatCut(h.ms)}
              class={cn(
                handle,
                h.side === "start" ? "-translate-x-full rounded-l-md" : "rounded-r-md",
                dragging === h.side && "ring-2 ring-ring",
              )}
              style:left={pct(h.ms)}
              onpointerdown={(e) => startDrag(e, h.side)}
              onpointermove={moveDrag}
              onpointerup={endDrag}
              onpointercancel={endDrag}
              onkeydown={(e) => nudge(e, h.side)}
            >
              <span class="h-4 w-0.5 rounded-full bg-primary-foreground" aria-hidden="true"></span>
            </div>
          {/each}
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" onclick={() => setCut("start", at)}>
          {m.video_trim_start_here()}
        </Button>
        <Button variant="outline" size="sm" onclick={() => setCut("end", at)}>
          {m.video_trim_end_here()}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={keepsAll(cut, duration)}
          onclick={() => {
            cut = { start_ms: 0, end_ms: duration };
          }}
        >
          <Undo2 />
          {m.video_trim_whole()}
        </Button>
        <span class="ml-auto text-sm text-muted-foreground tabular-nums">
          {m.video_trim_length({
            start: formatCut(cut.start_ms),
            end: formatCut(cut.end_ms),
            length: formatCut(cut.end_ms - cut.start_ms),
          })}
        </span>
      </div>
    {/if}

    <Dialog.Footer>
      <Button variant="outline" onclick={() => (open = false)}>{m.common_cancel()}</Button>
      <Button onclick={save} disabled={busy || !playable}>
        {busy ? m.photo_edit_saving() : m.common_save()}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
