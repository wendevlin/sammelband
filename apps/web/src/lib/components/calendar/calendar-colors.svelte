<script lang="ts">
import Ban from "@lucide/svelte/icons/ban";
import Check from "@lucide/svelte/icons/check";
import Pipette from "@lucide/svelte/icons/pipette";
import {
  CALENDAR_COLOR,
  CALENDAR_COLORS,
  CALENDAR_MONTHS,
  type CalendarSettings,
  calendarMonth,
  monthColor,
  monthName,
} from "@sammelband/shared";
import { calendarColorLabel, inkOn } from "#lib/calendar.ts";
import { Button } from "#lib/components/ui/button/index.ts";
import { m } from "#lib/paraglide/messages.js";
import { cn } from "#lib/utils.ts";

/**
 * A calendar's colours: one for all months and, for any month, one of its
 * own. Choose "all months" or a month above, then a colour below: a soft
 * one from the palette or any other.
 */
let {
  settings,
  onchange,
}: { settings: CalendarSettings; onchange: (next: CalendarSettings) => void } = $props();

/** What the colours below set: all months (null) or a month of the year (1–12). */
let target = $state<number | null>(null);

const months = $derived(
  Array.from({ length: CALENDAR_MONTHS }, (_, index) => ({
    index,
    month: calendarMonth(settings, index).month,
  })),
);
const current = $derived(
  target === null ? settings.color : (settings.monthColors[target - 1] ?? null),
);
const anyOwn = $derived(settings.monthColors.some((c) => c !== null));

function set(color: string | null) {
  if (target === null) {
    onchange({ ...settings, color });
    return;
  }
  const monthColors = [...settings.monthColors];
  monthColors[target - 1] = color;
  onchange({ ...settings, monthColors });
}

function pick(e: Event) {
  const value = (e.currentTarget as HTMLInputElement).value.toLowerCase();
  if (CALENDAR_COLOR.test(value)) set(value);
}

const isPalette = (c: string | null) => CALENDAR_COLORS.some((x) => x.color === c);
</script>

<fieldset class="grid gap-3">
  <legend class="mb-1 text-sm font-medium">{m.calendar_colors()}</legend>
  <p class="text-xs text-muted-foreground">{m.calendar_colors_hint()}</p>

  <div class="flex flex-wrap gap-1.5">
    {@render chip(null, m.calendar_color_all(), settings.color)}
    {#each months as x (x.month)}
      {@render chip(
        x.month,
        monthName(settings.locale, x.month, "short"),
        monthColor(settings, x.index),
      )}
    {/each}
  </div>

  <div class="flex flex-wrap items-center gap-2">
    <button
      type="button"
      class={cn(
        "flex size-8 items-center justify-center rounded-full border text-muted-foreground transition-shadow",
        target !== null && "border-2 border-dashed border-foreground/40",
        current === null && "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
      title={target === null ? m.calendar_color_none() : m.calendar_color_inherit()}
      aria-label={target === null ? m.calendar_color_none() : m.calendar_color_inherit()}
      aria-pressed={current === null}
      onclick={() => set(null)}
      style:background-color={target !== null && settings.color ? settings.color : undefined}
    >
      {#if target === null || !settings.color}
        <Ban class="size-4" />
      {/if}
    </button>
    {#each CALENDAR_COLORS as c (c.id)}
      <button
        type="button"
        class={cn(
          "flex size-8 items-center justify-center rounded-full border border-black/10 transition-shadow",
          current === c.color && "ring-2 ring-primary ring-offset-2 ring-offset-background",
        )}
        style:background-color={c.color}
        title={calendarColorLabel(c.id)}
        aria-label={calendarColorLabel(c.id)}
        aria-pressed={current === c.color}
        onclick={() => set(c.color)}
      >
        {#if current === c.color}
          <Check class="size-4" style="color: {inkOn(c.color)}" />
        {/if}
      </button>
    {/each}
    <label
      class={cn(
        "relative flex size-8 cursor-pointer items-center justify-center rounded-full border text-muted-foreground transition-shadow focus-within:ring-2 focus-within:ring-ring",
        current !== null &&
          !isPalette(current) &&
          "ring-2 ring-primary ring-offset-2 ring-offset-background",
      )}
      title={m.calendar_color_custom()}
      style:background-color={current !== null && !isPalette(current) ? current : undefined}
    >
      <Pipette
        class="size-4"
        style={current !== null && !isPalette(current) ? `color: ${inkOn(current)}` : ""}
      />
      <input
        type="color"
        class="absolute inset-0 size-full cursor-pointer opacity-0"
        aria-label={m.calendar_color_custom()}
        value={current ?? "#b7c9b0"}
        onchange={pick}
      >
    </label>
  </div>

  {#if anyOwn}
    <div>
      <Button
        variant="outline"
        size="sm"
        onclick={() => {
          target = null;
          onchange({ ...settings, monthColors: settings.monthColors.map(() => null) });
        }}
        >{m.calendar_color_reset_months()}</Button
      >
    </div>
  {/if}
</fieldset>

{#snippet chip(month: number | null, text: string, color: string | null)}
  <button
    type="button"
    aria-pressed={target === month}
    onclick={() => (target = month)}
    class={cn(
      "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors",
      target === month
        ? "border-primary bg-accent text-foreground"
        : "text-muted-foreground hover:bg-muted",
    )}
  >
    <span
      class="size-3 rounded-full border border-black/10"
      style:background-color={color ?? "transparent"}
    ></span>
    {text}
  </button>
{/snippet}
