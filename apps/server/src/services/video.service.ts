import { mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { availableParallelism } from "node:os";
import type { Photo as PhotoWithImage, VideoProgress, VideoTrim } from "@sammelband/shared";
import { config } from "../config";
import { db } from "../db/client";
import type { ImageFile } from "../db/schema";
import { fail, must } from "../lib/errors";
import { emit, topics } from "../lib/events";
import { createJobQueue } from "../lib/job-queue";
import { serveFile } from "../lib/range";
import { imageDecoding } from "../lib/semaphore";
import { originalPath, originalsDir, videoPath, videosDir } from "../lib/storage-paths";
import { currentTenantId, runInTenant, tdb } from "../lib/tenant-context";
import {
  type ConvertWatch,
  convert,
  defaultPosterMs,
  frameAt,
  playableAsIs,
  probe,
  trim,
  type VideoInfo,
  videoTools,
  videoToolsAvailable,
} from "../lib/video";
import * as imageService from "./image.service";
import { currentTenant, releaseStorage, reserveStorage } from "./tenant.service";

// Videos in albums. An upload is streamed to disk (videos are large), checked
// with ffprobe and stored with a still frame as its image: from then on it is
// a photo like any other (thumbnails, covers, captions, the PDF). A background
// job converts the upload into the stored format (lib/video.ts), one at a
// time, and deletes the upload; until then the video is "processing". The
// quota counts what is on disk: the upload, later the converted file, plus
// the poster.
//
// Trimming replaces a video with a part of it, to save space: nothing of the
// rest is kept. The same job queue cuts it into a new file; until then the
// photo shows the new file (in processing) and keeps the original as
// `source_image_file_id`, with the part to keep as `edit`. Once cut, the
// original is deleted (unless another photo shows it); if cutting fails, the
// photo shows the original again.

const MB = 1024 * 1024;

/**
 * Upload a video into a section; the conversion follows in the background.
 * `declaredSize` (the request's Content-Length) refuses a video that can't
 * fit before it is sent.
 */
export async function uploadVideo(
  body: ReadableStream<Uint8Array> | null,
  sectionId: string,
  uploaderId: string,
  declaredSize?: number,
): Promise<imageService.UploadedPhoto> {
  if (!videoToolsAvailable()) throw fail("videos_unavailable");
  const albumId = await imageService.sectionAlbum(sectionId);
  if (!body) throw fail("no_files");
  if (declaredSize) {
    const max = config.MAX_VIDEO_UPLOAD_BYTES;
    if (declaredSize > max) throw fail("video_too_large", { maxMb: Math.round(max / MB) });
    const { quota_bytes, storage_used_bytes } = await currentTenant();
    if (quota_bytes !== null && storage_used_bytes + declaredSize > quota_bytes) {
      throw fail("quota_exceeded");
    }
  }

  mkdirSync(videosDir(currentTenantId()), { recursive: true });
  const source = `${Bun.randomUUIDv7()}.upload`;
  const sourcePath = videoPath(source);
  let keepSource = false;
  try {
    const { size, contentHash } = await receive(body, sourcePath);
    const stored = () =>
      tdb()
        .selectFrom("image_files")
        .selectAll()
        .where("content_hash", "=", contentHash)
        .executeTakeFirst();
    const existing = await stored();
    if (existing?.video_status === "failed") {
      // Its conversion failed before: try again with this upload.
      await reserveStorage(size);
      const result = await tdb()
        .updateTable("image_files")
        .set((eb) => ({
          video_status: "processing",
          video_source: source,
          file_size: eb("file_size", "+", size),
        }))
        .where("id", "=", existing.id)
        .where("video_status", "=", "failed")
        .executeTakeFirst();
      if (Number(result.numUpdatedRows) === 1) {
        keepSource = true;
        enqueue({ tenantId: currentTenantId(), imageFileId: existing.id });
        await imageService.imageFileChanged(existing.id);
      } else {
        await releaseStorage(size);
      }
    }
    if (existing) {
      const current = must(await stored(), "Image");
      return imageService.addPhoto(albumId, sectionId, current, uploaderId, true);
    }

    const info = await videoTools.run(() => probe(sourcePath));
    if (!info) throw fail("unreadable_video");
    let imageFile: ImageFile;
    let deduplicated = false;
    try {
      const posterMs = defaultPosterMs(info.durationMs);
      imageFile = await storeVideoFile(
        await poster(sourcePath, posterMs, info),
        {
          content_hash: contentHash,
          duration_ms: info.durationMs,
          poster_ms: posterMs,
          video_source: source,
        },
        size,
      );
      keepSource = true;
    } catch (err) {
      // The same video uploaded at the same moment: the other upload stored it.
      const other = await stored();
      if (!other) throw err;
      imageFile = other;
      deduplicated = true;
    }
    const uploaded = await imageService.addPhoto(
      albumId,
      sectionId,
      imageFile,
      uploaderId,
      deduplicated,
    );
    if (!deduplicated) enqueue({ tenantId: currentTenantId(), imageFileId: imageFile.id });
    return uploaded;
  } finally {
    if (!keepSource) rmSync(sourcePath, { force: true });
  }
}

/** Write the request body to `path`, hashing it on the way; refuses more than the limit. */
async function receive(
  body: ReadableStream<Uint8Array>,
  path: string,
): Promise<{ size: number; contentHash: string }> {
  const max = config.MAX_VIDEO_UPLOAD_BYTES;
  const hasher = new Bun.CryptoHasher("sha256");
  const sink = Bun.file(path).writer();
  let size = 0;
  try {
    for await (const chunk of body) {
      size += chunk.byteLength;
      if (size > max) throw fail("video_too_large", { maxMb: Math.round(max / MB) });
      hasher.update(chunk);
      sink.write(chunk);
    }
  } finally {
    await sink.end();
  }
  if (size === 0) throw fail("no_files");
  return { size, contentHash: hasher.digest("hex") };
}

/** A still frame of a video, ready to store as its image. */
async function poster(path: string, ms: number, info: VideoInfo) {
  const bytes = await videoTools.run(() => frameAt(path, ms, info));
  if (bytes.byteLength === 0) throw fail("unreadable_video");
  return imageDecoding.run(async () => {
    const image = new Bun.Image(bytes);
    const { width, height } = await image.metadata().catch(() => ({ width: 0, height: 0 }));
    if (!width || !height) throw fail("unreadable_video");
    return { bytes, width, height, placeholder: await new Bun.Image(bytes).placeholder() };
  });
}

type Poster = Awaited<ReturnType<typeof poster>>;

/**
 * Record a new video in processing: its poster as the image, plus what the
 * job will turn into the video (an upload of `uploadSize` bytes, or a trim).
 */
async function storeVideoFile(
  frame: Poster,
  row: Pick<ImageFile, "content_hash" | "duration_ms" | "poster_ms" | "video_source">,
  uploadSize: number,
  overQuota = false,
): Promise<ImageFile> {
  const total = uploadSize + frame.bytes.byteLength;
  await reserveStorage(total, { overQuota });
  const filename = `${Bun.randomUUIDv7()}.bin`;
  const path = originalPath(filename);
  try {
    mkdirSync(originalsDir(currentTenantId()), { recursive: true });
    await Bun.write(path, frame.bytes);
    const imageFile: ImageFile = {
      ...row,
      id: Bun.randomUUIDv7(),
      tenant_id: currentTenantId(),
      filename,
      width: frame.width,
      height: frame.height,
      file_size: total,
      placeholder: frame.placeholder,
      created_at: Date.now(),
      kind: "video",
      video_filename: null,
      video_status: "processing",
    };
    await tdb().insertInto("image_files").values(imageFile).execute();
    return imageFile;
  } catch (err) {
    rmSync(path, { force: true });
    await releaseStorage(total);
    throw err;
  }
}

// --- Converting -------------------------------------------------------------------

type Job = { tenantId: string; imageFileId: string };

const queue = createJobQueue<Job>("video", (job) =>
  runInTenant(job.tenantId, () => convertVideo(job.imageFileId)),
);

// What the queue is doing, for the status dialog: the videos waiting (in
// order, all tenants), and the one being converted with its progress and the
// resources its ffmpeg uses. Only in memory, like the queue.
const waiting = new Set<string>();
type Running = {
  id: string;
  mode: "copy" | "encode";
  durationMs: number;
  startedAt: number;
  doneMs: number;
  speed: number | null;
  pid: number | null;
  cpuPercent: number | null;
  memoryBytes: number | null;
  /** The last CPU reading: ffmpeg's CPU time (s) at a moment (ms). */
  cpuSample: { seconds: number; at: number } | null;
};
let running: Running | null = null;

function enqueue(job: Job): void {
  waiting.add(job.imageFileId);
  queue.enqueue(job);
}

/** Linux reports CPU time in these ticks (USER_HZ, 100 nearly everywhere). */
const TICKS_PER_SECOND = 100;
/** How often the resources are read while a conversion runs. */
const SAMPLE_MS = 1000;

/** Read the CPU and memory ffmpeg uses from /proc (Linux; elsewhere they stay unknown). */
function sampleResources(r: Running): void {
  if (r.pid === null) return;
  try {
    const stat = readFileSync(`/proc/${r.pid}/stat`, "utf8");
    // After "pid (name) ": state is field 0, utime 11, stime 12.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const seconds = (Number(fields[11]) + Number(fields[12])) / TICKS_PER_SECOND;
    const now = Date.now();
    // CPU time comes in 10 ms ticks: over less than a second the share jumps
    // about, so a reading in between (a status request) keeps the last one.
    if (!r.cpuSample || now - r.cpuSample.at >= SAMPLE_MS) {
      if (r.cpuSample) {
        r.cpuPercent = Math.round(
          ((seconds - r.cpuSample.seconds) / ((now - r.cpuSample.at) / 1000)) * 100,
        );
      }
      r.cpuSample = { seconds, at: now };
    }
    const rss = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${r.pid}/status`, "utf8"));
    r.memoryBytes = rss ? Number(rss[1]) * 1024 : null;
  } catch {
    // Finished meanwhile, or no /proc.
  }
}

/** Wait until queued conversions are done (tests). */
export function videosIdle(): Promise<void> {
  return queue.idle();
}

/**
 * Startup: queue the conversions a restart interrupted, in every tenant.
 * Without ffmpeg they wait for a start that has it, rather than fail and
 * lose their uploads.
 */
export async function resumeVideos(): Promise<void> {
  if (!videoToolsAvailable()) return;
  const rows = await db
    .selectFrom("image_files")
    .select(["id", "tenant_id"])
    .where("video_status", "=", "processing")
    .orderBy("created_at")
    .execute();
  for (const row of rows) enqueue({ tenantId: row.tenant_id, imageFileId: row.id });
}

const getFile = async (id: string) =>
  (await tdb().selectFrom("image_files").selectAll().where("id", "=", id).executeTakeFirst()) ??
  null;

/** A trimmed video's original and the part to keep, from the photo that shows it. */
async function trimOf(id: string): Promise<(VideoTrim & { from: string }) | null> {
  const row = await tdb()
    .selectFrom("photos as p")
    .innerJoin("image_files as s", "s.id", "p.source_image_file_id")
    .select(["p.edit", "s.video_filename"])
    .where("p.image_file_id", "=", id)
    .executeTakeFirst();
  const cut = imageService.parseTrim(row?.edit ?? null);
  return cut && row?.video_filename ? { ...cut, from: row.video_filename } : null;
}

/** Make a video in processing playable: convert its upload, or cut its trim. */
async function convertVideo(id: string): Promise<void> {
  waiting.delete(id);
  const row = await getFile(id);
  if (row?.video_status !== "processing") return;
  // Uploads are counted in the quota until they are converted; a trim has none.
  const upload = row.video_source ? videoPath(row.video_source) : null;
  const uploadSize = upload ? (statSync(upload, { throwIfNoEntry: false })?.size ?? 0) : 0;
  const filename = `${Bun.randomUUIDv7()}.mp4`;
  const part = videoPath(`${filename}.part`);
  /** Reserved for the new file but not yet on the row's `file_size`. */
  let reserved = 0;
  /** The row has the new file: from here on, nothing may undo it. */
  let committed = false;
  try {
    const live: Running = {
      id,
      mode: "encode",
      durationMs: Number(row.duration_ms ?? 0),
      startedAt: Date.now(),
      doneMs: 0,
      speed: null,
      pid: null,
      cpuPercent: null,
      memoryBytes: null,
      cpuSample: null,
    };
    let work: (watch: ConvertWatch) => Promise<void>;
    if (upload) {
      const info = await videoTools.run(() => probe(upload));
      if (!info) throw fail("unreadable_video");
      live.mode = playableAsIs(info) ? "copy" : "encode";
      live.durationMs = info.durationMs;
      work = (watch) => convert(upload, part, info, watch);
    } else {
      const cut = await trimOf(id);
      if (!cut) throw fail("video_not_found");
      work = (watch) => trim(videoPath(cut.from), part, cut.start_ms, cut.end_ms, watch);
    }
    running = live;
    const sampler = setInterval(() => sampleResources(live), SAMPLE_MS);
    try {
      await work({
        onStart: (pid) => {
          live.pid = pid;
          sampleResources(live);
        },
        onProgress: ({ doneMs, speed }) => {
          live.doneMs = doneMs;
          live.speed = speed;
        },
      });
    } finally {
      clearInterval(sampler);
      running = null;
    }
    const size = statSync(part).size;
    // Converted files are nearly always smaller; a larger one needs the room.
    // A trim frees its original once cut (trimVideo checked a shared one).
    if (size > uploadSize) {
      await reserveStorage(size - uploadSize, { overQuota: !upload });
      reserved = size - uploadSize;
    }
    renameSync(part, videoPath(filename));
    const result = await tdb()
      .updateTable("image_files")
      .set((eb) => ({
        video_filename: filename,
        video_status: "ready",
        video_source: null,
        // Relative: a new poster may have changed the size meanwhile.
        file_size: eb("file_size", "+", size - uploadSize),
      }))
      .where("id", "=", id)
      .where("video_status", "=", "processing")
      .executeTakeFirst();
    if (Number(result.numUpdatedRows) === 0) {
      // Deleted while it was converted: its storage went with the row.
      rmSync(videoPath(filename), { force: true });
      await releaseStorage(reserved);
      return;
    }
    committed = true;
    if (upload) rmSync(upload, { force: true });
    if (size < uploadSize) await releaseStorage(uploadSize - size);
  } catch (err) {
    if (committed) {
      // Only tidying up the upload failed: the video is fine.
      console.error("[video] removing the upload failed", { id, err });
    } else if (!(await failed(id, err, { upload, uploadSize, part, filename, reserved }))) {
      return;
    }
  }
  if (committed && !upload) {
    // A trim is cut: its original goes (a failure here only leaves it behind).
    await imageService
      .forgetOriginals(id)
      .catch((err) => console.error("[video] deleting a trimmed original failed", { id, err }));
  }
  await imageService.imageFileChanged(id);
  emit({ topic: topics.storageStats(), kind: "updated" });
}

/**
 * Record that a conversion or trim failed and tidy up after it: its files, its
 * storage, and for a trim the photos go back to their original. False if the
 * row was deleted meanwhile (nothing went wrong then).
 */
async function failed(
  id: string,
  err: unknown,
  job: {
    upload: string | null;
    uploadSize: number;
    part: string;
    filename: string;
    reserved: number;
  },
): Promise<boolean> {
  const { upload, uploadSize } = job;
  rmSync(job.part, { force: true });
  rmSync(videoPath(job.filename), { force: true });
  await releaseStorage(job.reserved);
  const result = await tdb()
    .updateTable("image_files")
    .set((eb) => ({
      video_status: "failed",
      video_source: null,
      file_size: eb("file_size", "-", uploadSize),
    }))
    .where("id", "=", id)
    .where("video_status", "=", "processing")
    .executeTakeFirst();
  if (Number(result.numUpdatedRows) === 0) return false;
  console.error("[video] conversion failed", { id, err });
  if (upload) rmSync(upload, { force: true });
  await releaseStorage(uploadSize);
  if (!upload) await imageService.restoreOriginals(id);
  return true;
}

/** How far a video is: waiting, being converted (with the resources it takes), or done. */
export async function videoProgress(photoId: string): Promise<VideoProgress> {
  const photo = await tdb()
    .selectFrom("photos")
    .select("image_file_id")
    .where("id", "=", photoId)
    .executeTakeFirst();
  if (!photo) throw fail("photo_not_found");
  const file = must(await getFile(photo.image_file_id), "Image");
  if (file.kind !== "video") throw fail("not_a_video");
  const ahead = [...waiting].indexOf(file.id);
  const live = running?.id === file.id ? running : null;
  if (live) sampleResources(live);
  const elapsed = live ? Date.now() - live.startedAt : 0;
  const share = live && live.durationMs > 0 ? Math.min(1, live.doneMs / live.durationMs) : null;
  return {
    status: file.video_status ?? "processing",
    // Waiting: the videos before it, plus the one being converted now.
    waiting:
      file.video_status === "processing" && !live ? Math.max(0, ahead) + (running ? 1 : 0) : null,
    running: live
      ? {
          mode: live.mode,
          progress: share,
          elapsed_ms: elapsed,
          // From the pace so far, once there is one.
          remaining_ms: share && share > 0.02 ? Math.round((elapsed / share) * (1 - share)) : null,
          speed: live.speed,
          cpu_percent: live.cpuPercent,
          memory_bytes: live.memoryBytes,
        }
      : null,
    cores: availableParallelism(),
    duration_ms: file.duration_ms === null ? null : Number(file.duration_ms),
    upload_bytes: file.video_source
      ? (statSync(videoPath(file.video_source), { throwIfNoEntry: false })?.size ?? null)
      : null,
  };
}

// --- The poster -------------------------------------------------------------------

/** Take the video's still image from `ms` (e.g. the frame paused at in the editor). */
export async function setPoster(photoId: string, ms: number): Promise<PhotoWithImage> {
  const photo = await tdb()
    .selectFrom("photos")
    .select(["id", "image_file_id"])
    .where("id", "=", photoId)
    .executeTakeFirst();
  if (!photo) throw fail("photo_not_found");
  const file = must(await getFile(photo.image_file_id), "Image");
  if (file.kind !== "video") throw fail("not_a_video");
  const playable = file.video_filename ?? file.video_source;
  if (!playable) throw fail("video_not_ready");
  const path = videoPath(playable);
  const info = await videoTools.run(() => probe(path));
  if (!info) throw fail("unreadable_video");
  const at = Math.max(0, Math.min(Math.round(ms), info.durationMs - 1));
  const frame = await poster(path, at, info);

  const oldSize = statSync(originalPath(file.filename), { throwIfNoEntry: false })?.size ?? 0;
  const newSize = frame.bytes.byteLength;
  if (newSize > oldSize) await reserveStorage(newSize - oldSize);
  const filename = `${Bun.randomUUIDv7()}.bin`;
  let replaced: boolean;
  try {
    await Bun.write(originalPath(filename), frame.bytes);
    const result = await tdb()
      .updateTable("image_files")
      .set((eb) => ({
        filename,
        width: frame.width,
        height: frame.height,
        placeholder: frame.placeholder,
        poster_ms: at,
        file_size: eb("file_size", "+", newSize - oldSize),
      }))
      .where("id", "=", file.id)
      // Two changes at once: the first one wins, this one is dropped.
      .where("filename", "=", file.filename)
      .executeTakeFirst();
    replaced = Number(result.numUpdatedRows) === 1;
  } catch (err) {
    rmSync(originalPath(filename), { force: true });
    if (newSize > oldSize) await releaseStorage(newSize - oldSize);
    throw err;
  }
  if (!replaced) {
    rmSync(originalPath(filename), { force: true });
    if (newSize > oldSize) await releaseStorage(newSize - oldSize);
    const [current] = await imageService.photosWithImage({ ids: [photoId] });
    return must(current, "Photo");
  }
  if (newSize < oldSize) await releaseStorage(oldSize - newSize);
  imageService.removeImageFromDisk(file.filename);

  // The poster may be an album's cover, in any album that has this video.
  const albums = await tdb()
    .selectFrom("photos")
    .select("album_id")
    .distinct()
    .where("image_file_id", "=", file.id)
    .execute();
  for (const { album_id } of albums) await imageService.albumChanged(album_id);
  await imageService.imageFileChanged(file.id);
  const [updated] = await imageService.photosWithImage({ ids: [photoId] });
  return must(updated, "Photo");
}

// --- Trimming -------------------------------------------------------------------

/** Shortest part of a video that can be kept. */
const MIN_TRIM_MS = 500;
/** A cut this close to the start or end counts as none there. */
const TRIM_SLACK_MS = 50;

/**
 * Keep only `startMs` to `endMs` of a video; the rest is deleted for good once
 * it is cut, in the background. Until then the photo shows the new poster as
 * "processing"; trimming again meanwhile starts from the original again.
 */
export async function trimVideo(
  photoId: string,
  startMs: number,
  endMs: number,
): Promise<PhotoWithImage> {
  const photo = await imageService.getPhoto(photoId);
  if (!photo) throw fail("photo_not_found");
  const source = must(await getFile(photo.source_image_file_id ?? photo.image_file_id), "Image");
  if (source.kind !== "video") throw fail("not_a_video");
  if (source.video_status !== "ready" || !source.video_filename) throw fail("video_not_ready");
  if (!videoToolsAvailable()) throw fail("videos_unavailable");
  const duration = Number(source.duration_ms ?? 0);
  const start = Math.max(0, Math.round(startMs));
  const end = Math.min(duration, Math.round(endMs));
  // All of it: nothing to cut (or to cut any more, if a trim is waiting).
  if (start <= TRIM_SLACK_MS && end >= duration - TRIM_SLACK_MS) {
    return imageService.resetPhoto(photoId);
  }
  if (end - start < MIN_TRIM_MS) throw fail("video_trim_too_short");
  const cut: VideoTrim = { start_ms: start, end_ms: end };

  const sourcePath = videoPath(source.video_filename);
  // Once cut, the original's space comes back, so a trim may go over the
  // quota meanwhile. Unless another photo shows the original too: then it
  // stays, and the trim has to fit (roughly its share of the original).
  const shared = await tdb()
    .selectFrom("photos")
    .select("id")
    .where("id", "!=", photo.id)
    .where((eb) =>
      eb.or([eb("image_file_id", "=", source.id), eb("source_image_file_id", "=", source.id)]),
    )
    .executeTakeFirst();
  if (shared) {
    const { quota_bytes, storage_used_bytes } = await currentTenant();
    const estimate =
      ((statSync(sourcePath, { throwIfNoEntry: false })?.size ?? 0) * (end - start)) / duration;
    if (quota_bytes !== null && storage_used_bytes + estimate > quota_bytes) {
      throw fail("quota_exceeded");
    }
  }
  const info = await videoTools.run(() => probe(sourcePath));
  if (!info) throw fail("unreadable_video");
  const at = await posterWithin(photo, source, cut);
  const file = await storeVideoFile(
    await poster(sourcePath, at, info),
    {
      // Never shared: every trim is its own file.
      content_hash: `trim:${Bun.randomUUIDv7()}`,
      duration_ms: end - start,
      poster_ms: at - start,
      video_source: null,
    },
    0,
    !shared,
  );
  let shown: PhotoWithImage;
  try {
    shown = await imageService.replaceImage(photo, file.id, source.id, cut);
  } catch (err) {
    // E.g. another trim of this photo was cut meanwhile and deleted the original.
    await imageService.dropIfUnused([file.id]);
    throw err;
  }
  // Queued once the photo points at it: the job finds its original there.
  enqueue({ tenantId: currentTenantId(), imageFileId: file.id });
  return shown;
}

/**
 * Where in the original the trimmed video's poster is from: the frame shown
 * now, if it is in the part kept, else a moment into that part.
 */
async function posterWithin(
  photo: { image_file_id: string; source_image_file_id: string | null; edit: string | null },
  source: ImageFile,
  cut: VideoTrim,
): Promise<number> {
  let shownAt = source.poster_ms === null ? null : Number(source.poster_ms);
  const before = photo.source_image_file_id ? imageService.parseTrim(photo.edit) : null;
  if (before) {
    const current = await getFile(photo.image_file_id);
    if (current?.poster_ms != null) shownAt = before.start_ms + Number(current.poster_ms);
  }
  if (shownAt !== null && shownAt >= cut.start_ms && shownAt < cut.end_ms) return shownAt;
  return cut.start_ms + defaultPosterMs(cut.end_ms - cut.start_ms);
}

// --- Playing ------------------------------------------------------------------------

// Stored names are "<uuid>.mp4"; anything else never reaches the filesystem.
const VIDEO_RE = /^[0-9a-f-]{36}\.mp4$/;

/** A converted video of the current tenant, in parts as the player asks (Range). */
export async function serveVideo(filename: string, range: string | undefined): Promise<Response> {
  if (!VIDEO_RE.test(filename)) throw fail("video_not_found");
  const row = await tdb()
    .selectFrom("image_files")
    .select("id")
    .where("video_filename", "=", filename)
    .executeTakeFirst();
  if (!row) throw fail("video_not_found");
  const file = Bun.file(videoPath(filename));
  if (!(await file.exists())) throw fail("video_not_found");
  return serveFile(file, range, {
    "Content-Type": "video/mp4",
    "Cache-Control": "private, max-age=31536000, immutable",
  });
}
