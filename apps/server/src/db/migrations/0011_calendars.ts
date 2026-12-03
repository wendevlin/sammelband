import type { Kysely } from "kysely";

// Calendar albums. `kind` is "book" (every album so far) or "calendar": twelve
// sections, one per month, created with the album. `calendar` holds a
// calendar's settings as JSON (CalendarSettings: start month and year,
// language, how months are labelled); null for photo books.

// biome-ignore lint/suspicious/noExplicitAny: migrations run against a changing schema
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .alterTable("albums")
    .addColumn("kind", "text", (c) => c.notNull().defaultTo("book"))
    .execute();
  await db.schema.alterTable("albums").addColumn("calendar", "text").execute();
}

// biome-ignore lint/suspicious/noExplicitAny: see up()
export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.alterTable("albums").dropColumn("calendar").execute();
  await db.schema.alterTable("albums").dropColumn("kind").execute();
}
