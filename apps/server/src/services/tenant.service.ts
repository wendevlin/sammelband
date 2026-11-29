import { rmSync, statSync } from "node:fs";
import type { InstanceOverview, TenantInfo, TenantOverview } from "@sammelband/shared";
import { sql } from "kysely";
import { config } from "../config";
import { db, dbType } from "../db/client";
import type { Tenant } from "../db/schema";
import { fail, must } from "../lib/errors";
import { tenantDir } from "../lib/storage-paths";
import { currentTenantId } from "../lib/tenant-context";
import { isValidTimeZone, serverTimeZone } from "../lib/timezone";
import { type CreatedInvite, createInvite } from "./invite.service";
import * as twoFactorService from "./two-factor.service";

// Tenants ("Sammelbände"). The instance functions here are for the superadmin
// and work across tenants on purpose: they see names, counts and storage
// numbers, never content.

export type { TenantInfo };

async function getTenant(id: string): Promise<Tenant | null> {
  return (
    (await db.selectFrom("tenants").selectAll().where("id", "=", id).executeTakeFirst()) ?? null
  );
}

async function requireTenant(id: string): Promise<Tenant> {
  const tenant = await getTenant(id);
  if (!tenant) throw fail("sammelband_not_found");
  return tenant;
}

/** The signed-in user's tenant. */
export async function currentTenant(): Promise<TenantInfo> {
  const tenant = await requireTenant(currentTenantId());
  return {
    ...info(tenant),
    two_factor_required_by_instance: await twoFactorService.requiredByInstance(),
  };
}

function info(t: Tenant): Omit<TenantInfo, "two_factor_required_by_instance"> {
  const { id, name, quota_bytes, storage_used_bytes, timezone } = t;
  return {
    id,
    name,
    quota_bytes,
    storage_used_bytes,
    timezone,
    two_factor_required: Boolean(t.two_factor_required),
    pdf_export_enabled: Boolean(t.pdf_export_enabled),
  };
}

/** Tenant admin: settings of the own Sammelband (name, time zone for share-link expiry, PDF export). */
export async function updateCurrentTenant(patch: {
  name?: string;
  timezone?: string;
  pdfExportEnabled?: boolean;
}): Promise<TenantInfo> {
  if (patch.name !== undefined && !patch.name.trim()) throw fail("name_required");
  if (patch.timezone !== undefined && !isValidTimeZone(patch.timezone)) {
    throw fail("unknown_timezone");
  }
  const changes = {
    ...(patch.name !== undefined && { name: patch.name.trim() }),
    ...(patch.timezone !== undefined && { timezone: patch.timezone }),
    ...(patch.pdfExportEnabled !== undefined && {
      pdf_export_enabled: patch.pdfExportEnabled ? 1 : 0,
    }),
  };
  // Nothing to set when the request only changed another setting (2FA).
  if (Object.keys(changes).length > 0) {
    await db.updateTable("tenants").set(changes).where("id", "=", currentTenantId()).execute();
  }
  return currentTenant();
}

/**
 * Count `bytes` of new originals against the current tenant's quota, or throw
 * 413. One conditional UPDATE, so concurrent uploads can't overshoot.
 */
export async function reserveStorage(
  bytes: number,
  /** For what frees more than it takes soon after (a video trim): never refused. */
  { overQuota = false }: { overQuota?: boolean } = {},
): Promise<void> {
  const result = await db
    .updateTable("tenants")
    .set((eb) => ({ storage_used_bytes: eb("storage_used_bytes", "+", bytes) }))
    .where("id", "=", currentTenantId())
    .$if(!overQuota, (q) =>
      q.where((eb) =>
        eb.or([
          eb("quota_bytes", "is", null),
          eb(eb("storage_used_bytes", "+", bytes), "<=", eb.ref("quota_bytes")),
        ]),
      ),
    )
    .executeTakeFirst();
  if (Number(result.numUpdatedRows) !== 1) {
    throw fail("quota_exceeded");
  }
}

export async function releaseStorage(bytes: number): Promise<void> {
  if (bytes <= 0) return;
  await db
    .updateTable("tenants")
    .set((eb) => ({ storage_used_bytes: eb("storage_used_bytes", "-", bytes) }))
    .where("id", "=", currentTenantId())
    .execute();
}

/**
 * Recompute storage_used_bytes from the files that actually exist (one
 * tenant, or all). The counter is updated incrementally on upload and delete;
 * this corrects drift, e.g. after a crash between writing a file and
 * recording it. Runs at startup and when the storage page loads.
 */
export async function reconcileStorage(tenantId?: string): Promise<void> {
  let q = db.updateTable("tenants").set((eb) => ({
    storage_used_bytes: eb(
      eb
        .selectFrom("image_files")
        .select((e) => e.fn.coalesce(e.fn.sum<number>("file_size"), e.lit(0)).as("used"))
        .whereRef("image_files.tenant_id", "=", "tenants.id"),
      "+",
      eb
        .selectFrom("album_exports")
        .select((e) => e.fn.coalesce(e.fn.sum<number>("file_size"), e.lit(0)).as("used"))
        .whereRef("album_exports.tenant_id", "=", "tenants.id")
        .where("status", "=", "done"),
    ).$castTo<number>(),
  }));
  if (tenantId) q = q.where("id", "=", tenantId);
  await q.execute();
}

async function insertTenant(
  name: string,
  quotaBytes: number | null,
  timezone: string | undefined,
): Promise<Tenant> {
  if (!name.trim()) throw fail("name_required");
  // The creating browser's zone, else the server's.
  const zone = timezone && isValidTimeZone(timezone) ? timezone : serverTimeZone();
  const tenant: Tenant = {
    id: Bun.randomUUIDv7(),
    name: name.trim(),
    quota_bytes: quotaBytes,
    storage_used_bytes: 0,
    suspended_at: null,
    created_at: Date.now(),
    timezone: zone,
    two_factor_required: 0,
    pdf_export_enabled: 0,
    disabled_export_profiles: "[]",
  };
  await db.insertInto("tenants").values(tenant).execute();
  return tenant;
}

/** First-run setup: the superadmin's own tenant. */
export function createFirstTenant(name: string, timezone?: string): Promise<Tenant> {
  return insertTenant(name, null, timezone);
}

// --- Superadmin ---------------------------------------------------------------

export async function listTenants(ownTenantId: string): Promise<TenantOverview[]> {
  const rows = await db
    .selectFrom("tenants as t")
    .selectAll("t")
    .select((eb) => [
      eb
        .selectFrom("user")
        .select((e) => e.fn.countAll<number>().as("n"))
        .whereRef("user.tenantId", "=", "t.id")
        .as("user_count"),
      eb
        .selectFrom("albums")
        .select((e) => e.fn.countAll<number>().as("n"))
        .whereRef("albums.tenant_id", "=", "t.id")
        .as("album_count"),
      eb
        .exists(
          eb
            .selectFrom("tenant_invites as i")
            .select("i.id")
            .whereRef("i.tenant_id", "=", "t.id")
            .where("i.role", "=", "admin")
            .where("i.used_at", "is", null)
            .where("i.expires_at", ">", Date.now()),
        )
        .as("invite_pending"),
    ])
    .orderBy("t.created_at")
    .execute();
  const byInstance = await twoFactorService.requiredByInstance();
  return rows.map((r) => ({
    ...r,
    ...info(r),
    two_factor_required_by_instance: byInstance,
    own: r.id === ownTenantId,
    user_count: Number(r.user_count ?? 0),
    album_count: Number(r.album_count ?? 0),
    invite_pending: !!r.invite_pending,
  }));
}

/** New Sammelband plus the invite link for its first admin. */
export async function createTenant(input: {
  name: string;
  quotaBytes: number | null;
  timezone?: string;
}): Promise<{ tenant: Tenant; invite: CreatedInvite }> {
  const tenant = await insertTenant(input.name, input.quotaBytes, input.timezone);
  const invite = await createInvite(tenant.id, "admin");
  return { tenant, invite };
}

/** A fresh admin invite; older unused ones stop working. */
export async function renewAdminInvite(id: string): Promise<CreatedInvite> {
  await requireTenant(id);
  return createInvite(id, "admin", { replaceUnused: true });
}

export async function updateTenant(
  ownTenantId: string,
  id: string,
  patch: { name?: string; quotaBytes?: number | null; suspended?: boolean },
): Promise<Tenant> {
  const tenant = await requireTenant(id);
  if (patch.suspended && id === ownTenantId) {
    throw fail("cannot_suspend_own_sammelband");
  }
  if (patch.name !== undefined && !patch.name.trim()) throw fail("name_required");
  const suspendedAt =
    patch.suspended === undefined
      ? tenant.suspended_at
      : patch.suspended
        ? (tenant.suspended_at ?? Date.now())
        : null;
  await db
    .updateTable("tenants")
    .set({
      name: patch.name?.trim() ?? tenant.name,
      quota_bytes: patch.quotaBytes === undefined ? tenant.quota_bytes : patch.quotaBytes,
      suspended_at: suspendedAt,
    })
    .where("id", "=", id)
    .execute();
  if (suspendedAt && !tenant.suspended_at) {
    // Sign everyone out right away; the session hook blocks new sign-ins.
    await db
      .deleteFrom("session")
      .where("userId", "in", (eb) => eb.selectFrom("user").select("id").where("tenantId", "=", id))
      .execute();
  }
  return must(await getTenant(id), "Sammelband");
}

/**
 * Delete a Sammelband with all its users, content and files. `confirmName`
 * must repeat its name. The superadmin's own Sammelband can't be deleted.
 */
export async function deleteTenant(
  ownTenantId: string,
  id: string,
  confirmName: string,
): Promise<void> {
  const tenant = await requireTenant(id);
  if (id === ownTenantId) throw fail("cannot_delete_own_sammelband");
  // Case-insensitive: the confirmation guards against slips, not typos in capitalisation.
  if (confirmName.trim().toLowerCase() !== tenant.name.toLowerCase()) {
    throw fail("confirm_name_mismatch");
  }
  await db.transaction().execute(async (trx) => {
    const users = (eb: typeof trx) => eb.selectFrom("user").select("id").where("tenantId", "=", id);
    await trx.deleteFrom("share_links").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("album_exports").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("export_profiles").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("source_accounts").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("source_settings").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("album_positions").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("folder_positions").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("folder_sort").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("photos").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("image_files").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("sections").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("albums").where("tenant_id", "=", id).execute();
    // folders.parent_id is ON DELETE RESTRICT.
    await trx.updateTable("folders").set({ parent_id: null }).where("tenant_id", "=", id).execute();
    await trx.deleteFrom("folders").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("tenant_invites").where("tenant_id", "=", id).execute();
    await trx.deleteFrom("session").where("userId", "in", users(trx)).execute();
    await trx.deleteFrom("account").where("userId", "in", users(trx)).execute();
    // better-auth rows keyed by the user: two-factor secrets (these would also
    // cascade) and verification rows whose value is the user id, i.e. trusted
    // devices ("trust-device-…") and pending password resets.
    await trx.deleteFrom("twoFactor").where("userId", "in", users(trx)).execute();
    await trx.deleteFrom("verification").where("value", "in", users(trx)).execute();
    await trx.deleteFrom("user").where("tenantId", "=", id).execute();
    await trx.deleteFrom("tenants").where("id", "=", id).execute();
  });
  rmSync(tenantDir(id), { recursive: true, force: true });
}

/** Instance-wide numbers for the superadmin. */
export async function instanceStats(): Promise<Omit<InstanceOverview, "tenants">> {
  return {
    database: { type: dbType, size_bytes: await databaseSize() },
    two_factor_required: await twoFactorService.requiredByInstance(),
  };
}

async function databaseSize(): Promise<number> {
  if (dbType === "postgres") {
    const { rows } = await sql<{
      size: number;
    }>`SELECT pg_database_size(current_database()) AS size`.execute(db);
    return Number(rows[0]?.size ?? 0);
  }
  // WAL mode: recent writes live in the -wal file until a checkpoint.
  let size = 0;
  for (const file of [config.DATABASE_PATH, `${config.DATABASE_PATH}-wal`]) {
    try {
      size += statSync(file).size;
    } catch {
      /* missing -wal is normal */
    }
  }
  return size;
}
