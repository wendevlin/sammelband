import { Hono } from "hono";
import { z } from "zod";
import { fail } from "../lib/errors";
import { validate } from "../lib/validate";
import { type AuthEnv, requireAuth } from "../middleware/auth.middleware";
import { uploadRateLimit } from "../middleware/rate-limit.middleware";
import * as imageService from "../services/image.service";
import * as videoService from "../services/video.service";

/** Mounted under /api/sections: photos are uploaded straight into a section. */
export const sectionPhotoRoutes = new Hono<AuthEnv>()
  .use("*", requireAuth)
  .post("/:sectionId/photos", uploadRateLimit, async (c) => {
    const body = await c.req.parseBody({ all: true });
    const raw = body.files;
    const files = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).filter(
      (f): f is File => f instanceof File,
    );
    if (files.length === 0) throw fail("no_files");
    const uploaded = [];
    // Sequential so sort_order follows the selection order.
    for (const f of files) {
      uploaded.push(await imageService.uploadPhoto(f, c.req.param("sectionId"), c.get("user").id));
    }
    return c.json({ uploaded }, 201);
  })
  // One video per request, the file itself as the body: streamed to disk.
  .post("/:sectionId/videos", uploadRateLimit, async (c) =>
    c.json(
      await videoService.uploadVideo(
        c.req.raw.body,
        c.req.param("sectionId"),
        c.get("user").id,
        Number(c.req.header("content-length")) || undefined,
      ),
      201,
    ),
  )
  .post(
    "/:sectionId/photos/reorder",
    validate(
      "json",
      z.object({ order: z.array(z.object({ id: z.string(), sortOrder: z.number() })) }),
    ),
    async (c) => {
      await imageService.reorderPhotos(c.req.param("sectionId"), c.req.valid("json").order);
      return c.json({ ok: true });
    },
  );

/** Mounted under /api/photos. */
export const photoRoutes = new Hono<AuthEnv>()
  .use("*", requireAuth)
  .patch(
    "/:photoId",
    validate("json", z.object({ caption: z.string().max(2000).nullable() })),
    async (c) =>
      c.json(await imageService.updateCaption(c.req.param("photoId"), c.req.valid("json").caption)),
  )
  // Rotated and cropped in the browser: the result as `file`, what was done as `edit` (JSON).
  .post("/:photoId/edit", uploadRateLimit, async (c) => {
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) throw fail("no_files");
    let edit: unknown;
    try {
      edit = JSON.parse(typeof body.edit === "string" ? body.edit : "");
    } catch {
      throw fail("invalid_input", { details: "edit: not JSON" });
    }
    const parsed = imageService.editSchema.safeParse(edit);
    if (!parsed.success) {
      throw fail("invalid_input", { details: `edit: ${parsed.error.issues[0]?.message ?? ""}` });
    }
    return c.json(await imageService.editPhoto(c.req.param("photoId"), file, parsed.data));
  })
  .delete("/:photoId/edit", async (c) =>
    c.json(await imageService.resetPhoto(c.req.param("photoId"))),
  )
  .get("/:photoId/video", async (c) =>
    c.json(await videoService.videoProgress(c.req.param("photoId"))),
  )
  .post(
    "/:photoId/poster",
    validate("json", z.object({ ms: z.number().int().min(0) })),
    async (c) =>
      c.json(await videoService.setPoster(c.req.param("photoId"), c.req.valid("json").ms)),
  )
  // Keep only a part of a video, in ms of the original; DELETE /edit shows all of it again.
  .post(
    "/:photoId/trim",
    validate(
      "json",
      z
        .object({ start_ms: z.number().min(0), end_ms: z.number().min(0) })
        .refine((t) => t.end_ms > t.start_ms, { message: "end_ms must be after start_ms" }),
    ),
    async (c) => {
      const { start_ms, end_ms } = c.req.valid("json");
      return c.json(await videoService.trimVideo(c.req.param("photoId"), start_ms, end_ms));
    },
  )
  .post(
    "/:photoId/move",
    validate("json", z.object({ sectionId: z.string(), beforeId: z.string().nullable() })),
    async (c) => {
      const { sectionId, beforeId } = c.req.valid("json");
      return c.json(await imageService.movePhoto(c.req.param("photoId"), sectionId, beforeId));
    },
  )
  .delete("/:photoId", async (c) => {
    await imageService.deletePhoto(c.req.param("photoId"));
    return c.json({ ok: true });
  });
