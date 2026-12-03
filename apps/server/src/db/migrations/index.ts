import type { Migration } from "kysely/migration";
import * as initial from "./0001_initial";
import * as twoFactor from "./0002_two_factor";
import * as sections from "./0003_sections";
import * as photoSources from "./0004_photo_sources";
import * as sourceStartLocation from "./0005_source_start_location";
import * as albumExports from "./0006_album_exports";
import * as exportAlbumVersion from "./0007_export_album_version";
import * as videos from "./0008_videos";
import * as photoEdits from "./0009_photo_edits";
import * as exportProfiles from "./0010_export_profiles";
import * as calendars from "./0011_calendars";

/**
 * All migrations, in order. Listed statically (instead of read from disk) so
 * they survive bundling. Names are stored in `kysely_migration`: never rename
 * or edit a migration that has shipped, add a new one instead.
 */
export const migrations: Record<string, Migration> = {
  "0001_initial": initial,
  "0002_two_factor": twoFactor,
  "0003_sections": sections,
  "0004_photo_sources": photoSources,
  "0005_source_start_location": sourceStartLocation,
  "0006_album_exports": albumExports,
  "0007_export_album_version": exportAlbumVersion,
  "0008_videos": videos,
  "0009_photo_edits": photoEdits,
  "0010_export_profiles": exportProfiles,
  "0011_calendars": calendars,
};
