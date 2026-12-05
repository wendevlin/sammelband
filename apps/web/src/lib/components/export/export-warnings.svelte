<script lang="ts">
import TriangleAlert from "@lucide/svelte/icons/triangle-alert";
import type { ExportWarning } from "@sammelband/shared";
import { m } from "#lib/paraglide/messages.js";

/** How a PDF came out: blank pages added, photos cropped a lot, calendar months without photos. */
let { warnings }: { warnings: ExportWarning[] } = $props();

const MESSAGES: Record<
  ExportWarning["code"],
  [(p: { count: number }) => string, (p: { count: number }) => string]
> = {
  blank_pages: [m.export_warning_blank_pages_one, m.export_warning_blank_pages_other],
  photos_cropped: [m.export_warning_photos_cropped_one, m.export_warning_photos_cropped_other],
  empty_months: [m.export_warning_empty_months_one, m.export_warning_empty_months_other],
  photos_left_out: [m.export_warning_photos_left_out_one, m.export_warning_photos_left_out_other],
};

function text(w: ExportWarning): string {
  const { count } = w.params;
  const [one, other] = MESSAGES[w.code];
  return count === 1 ? one({ count }) : other({ count });
}
</script>

{#if warnings.length > 0}
  <ul class="grid gap-1 text-sm text-muted-foreground">
    {#each warnings as w (w.code)}
      <li class="flex items-start gap-2">
        <TriangleAlert class="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-500" />
        <span>{text(w)}</span>
      </li>
    {/each}
  </ul>
{/if}
