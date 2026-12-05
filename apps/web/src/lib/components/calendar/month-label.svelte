<script lang="ts">
import { type CalendarSettings, monthLabelParts } from "@sammelband/shared";
import { inkOn } from "#lib/calendar.ts";
import { cn } from "#lib/utils.ts";

/**
 * A calendar month's label as the calendar's settings say: number and/or
 * name in its font, the number in the accent colour next to a name, the year
 * smaller. The PDF draws the same (services/pdf/calendar.ts). On a month's
 * colour (`fill`) it is all dark or all white, whichever reads.
 */
let {
  settings,
  index,
  fill = null,
  class: className = "",
}: { settings: CalendarSettings; index: number; fill?: string | null; class?: string } = $props();

const parts = $derived(monthLabelParts(settings, index));
</script>

<span
  class={cn(
    "inline-flex flex-wrap items-baseline gap-x-[0.4em]",
    settings.label.font === "serif" ? "font-heading" : "font-sans",
    settings.label.bold
      ? settings.label.font === "serif"
        ? "font-bold"
        : "font-semibold"
      : "font-normal",
    className,
  )}
  style:color={fill ? inkOn(fill) : undefined}
>
  {#if parts.number}
    <span class={parts.name && !fill ? "text-primary" : ""}>{parts.number}</span>
  {/if}
  {#if parts.name}
    <span>{parts.name}</span>
  {/if}
  {#if parts.year}
    <span class={cn("text-[0.6em]", !fill && "text-muted-foreground")}>{parts.year}</span>
  {/if}
</span>
