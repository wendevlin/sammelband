<script lang="ts">
import BookOpen from "@lucide/svelte/icons/book-open";
import CalendarDays from "@lucide/svelte/icons/calendar-days";
import type { Album, AlbumKind, CalendarSettings } from "@sammelband/shared";
import { post } from "#lib/api.ts";
import { attempt } from "#lib/attempt.ts";
import { newCalendarSettings } from "#lib/calendar.ts";
import CalendarStart from "#lib/components/calendar/calendar-start.svelte";
import { Button } from "#lib/components/ui/button/index.ts";
import * as Dialog from "#lib/components/ui/dialog/index.ts";
import { Input } from "#lib/components/ui/input/index.ts";
import { Label } from "#lib/components/ui/label/index.ts";
import { m } from "#lib/paraglide/messages.js";
import { cn } from "#lib/utils.ts";

/**
 * A new album: its title, and whether it is a photo book or a calendar (with
 * its first month). The rest of a calendar's settings are in the editor.
 */
let {
  open = $bindable(false),
  folderId,
  oncreated,
}: {
  open?: boolean;
  folderId: string | null;
  oncreated: (album: Album) => unknown;
} = $props();

const KINDS = [
  { id: "book", icon: BookOpen, label: m.album_kind_book, hint: m.album_kind_book_hint },
  {
    id: "calendar",
    icon: CalendarDays,
    label: m.album_kind_calendar,
    hint: m.album_kind_calendar_hint,
  },
] as const;

let title = $state("");
let kind = $state<AlbumKind>("book");
let calendar = $state<CalendarSettings>(newCalendarSettings());
let busy = $state(false);

$effect(() => {
  // A fresh form each time it opens.
  if (!open) return;
  title = "";
  kind = "book";
  calendar = newCalendarSettings();
});

async function submit(e: SubmitEvent) {
  e.preventDefault();
  const t = title.trim();
  if (!t) return;
  busy = true;
  const album = await attempt(() =>
    post<Album>("/albums", {
      title: t,
      folderId,
      kind,
      ...(kind === "calendar" && { calendar }),
    }),
  );
  busy = false;
  if (!album) return;
  open = false;
  await oncreated(album);
}
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="sm:max-w-md">
    <form class="grid gap-6" onsubmit={submit}>
      <Dialog.Header>
        <Dialog.Title>{kind === "calendar" ? m.calendar_new() : m.album_new()}</Dialog.Title>
      </Dialog.Header>
      <fieldset class="grid gap-2">
        <legend class="mb-2 text-sm font-medium">{m.album_new_kind()}</legend>
        <div class="grid grid-cols-2 gap-2">
          {#each KINDS as k (k.id)}
            <button
              type="button"
              aria-pressed={kind === k.id}
              onclick={() => (kind = k.id)}
              class={cn(
                "flex flex-col items-start gap-1.5 rounded-lg border p-3 text-left text-sm transition-colors",
                kind === k.id ? "border-primary bg-accent" : "hover:bg-muted",
              )}
            >
              <k.icon
                class={cn("size-5", kind === k.id ? "text-primary" : "text-muted-foreground")}
              />
              <span class="font-medium">{k.label()}</span>
              <span class="text-xs text-muted-foreground">{k.hint()}</span>
            </button>
          {/each}
        </div>
      </fieldset>
      <div class="grid gap-2">
        <Label for="new-album-title">{m.common_title()}</Label>
        <Input id="new-album-title" bind:value={title} required maxlength={200} />
      </div>
      {#if kind === "calendar"}
        <CalendarStart
          settings={calendar}
          idPrefix="new-calendar"
          onchange={(start) => (calendar = { ...calendar, ...start })}
        />
      {/if}
      <Dialog.Footer>
        <Button variant="outline" onclick={() => (open = false)}>{m.common_cancel()}</Button>
        <Button type="submit" disabled={busy || !title.trim()}>{m.common_create()}</Button>
      </Dialog.Footer>
    </form>
  </Dialog.Content>
</Dialog.Root>
