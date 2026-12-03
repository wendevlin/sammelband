<script lang="ts">
import {
  CALENDAR_LOCALES,
  type CalendarLocale,
  type CalendarSettings,
  calendarMonth,
  type MonthLabelStyle,
  type MonthPlacement,
  monthName,
} from "@sammelband/shared";
import { calendarLocaleLabel } from "#lib/calendar.ts";
import SimpleSelect from "#lib/components/app/simple-select.svelte";
import { Label } from "#lib/components/ui/label/index.ts";
import { Switch } from "#lib/components/ui/switch/index.ts";
import { m } from "#lib/paraglide/messages.js";
import { cn } from "#lib/utils.ts";
import CalendarStart from "./calendar-start.svelte";
import MonthLabel from "./month-label.svelte";

/**
 * A calendar's settings: when it starts, the months' language and how they
 * are labelled, with a preview of the first months as calendar pages (photo
 * above, month at the bottom, as in the PDF). Every change goes out at once.
 */
let {
  settings,
  onchange,
}: { settings: CalendarSettings; onchange: (next: CalendarSettings) => void } = $props();

const label = $derived(settings.label);
const setLabel = (patch: Partial<MonthLabelStyle>) =>
  onchange({ ...settings, label: { ...settings.label, ...patch } });

const locales = CALENDAR_LOCALES.map((l) => ({ value: l, label: calendarLocaleLabel(l) }));
const shows = [
  { value: "number_name", label: m.calendar_show_number_name() },
  { value: "number", label: m.calendar_show_number() },
  { value: "name", label: m.calendar_show_name() },
];
const placements = [
  { value: "strip", label: m.calendar_placement_strip() },
  { value: "slim", label: m.calendar_placement_slim() },
  { value: "overlay", label: m.calendar_placement_overlay() },
];
const fonts = [
  { value: "serif", label: m.calendar_font_serif() },
  { value: "sans", label: m.calendar_font_sans() },
];
/** The first month as an example of each number and name style. */
const first = $derived(calendarMonth(settings, 0).month);
const numbers = $derived([
  { value: "padded", label: String(first).padStart(2, "0") },
  { value: "plain", label: String(first) },
]);
const names = $derived([
  { value: "long", label: monthName(settings.locale, first, "long") },
  { value: "short", label: monthName(settings.locale, first, "short") },
]);
</script>

<div class="grid gap-6">
  <p class="text-sm text-muted-foreground">{m.calendar_settings_description()}</p>

  <CalendarStart
    {settings}
    idPrefix="calendar-settings"
    onchange={(start) => onchange({ ...settings, ...start })}
  />

  <div class="grid gap-1.5">
    <Label>{m.calendar_language()}</Label>
    <SimpleSelect
      label={m.calendar_language()}
      value={settings.locale}
      options={locales}
      onchange={(v) => onchange({ ...settings, locale: v as CalendarLocale })}
      class="w-full sm:w-80"
    />
  </div>

  <fieldset class="grid gap-4">
    <legend class="mb-2 text-sm font-medium">{m.calendar_label()}</legend>
    <div class="grid gap-4 sm:grid-cols-2">
      <div class="grid gap-1.5 sm:col-span-2">
        <Label class="text-xs text-muted-foreground">{m.calendar_placement()}</Label>
        <SimpleSelect
          label={m.calendar_placement()}
          value={label.placement}
          options={placements}
          onchange={(v) => setLabel({ placement: v as MonthPlacement })}
          class="w-full sm:w-80"
        />
      </div>
      <div class="grid gap-1.5">
        <Label class="text-xs text-muted-foreground">{m.calendar_label_show()}</Label>
        <SimpleSelect
          label={m.calendar_label_show()}
          value={label.show}
          options={shows}
          onchange={(v) => setLabel({ show: v as MonthLabelStyle["show"] })}
          class="w-full"
        />
      </div>
      <div class="grid gap-1.5">
        <Label class="text-xs text-muted-foreground">{m.calendar_label_font()}</Label>
        <SimpleSelect
          label={m.calendar_label_font()}
          value={label.font}
          options={fonts}
          onchange={(v) => setLabel({ font: v as MonthLabelStyle["font"] })}
          class="w-full"
        />
      </div>
      {#if label.show !== "name"}
        <div class="grid gap-1.5">
          <Label class="text-xs text-muted-foreground">{m.calendar_label_number()}</Label>
          <SimpleSelect
            label={m.calendar_label_number()}
            value={label.number}
            options={numbers}
            onchange={(v) => setLabel({ number: v as MonthLabelStyle["number"] })}
            class="w-full"
          />
        </div>
      {/if}
      {#if label.show !== "number"}
        <div class="grid gap-1.5">
          <Label class="text-xs text-muted-foreground">{m.calendar_label_name()}</Label>
          <SimpleSelect
            label={m.calendar_label_name()}
            value={label.name}
            options={names}
            onchange={(v) => setLabel({ name: v as MonthLabelStyle["name"] })}
            class="w-full"
          />
        </div>
      {/if}
    </div>
    <div class="grid gap-3 sm:grid-cols-3">
      {#if label.show !== "number"}
        {@render toggle("calendar-uppercase", m.calendar_label_uppercase(), label.uppercase, (v) =>
          setLabel({ uppercase: v }),
        )}
      {/if}
      {@render toggle("calendar-bold", m.calendar_label_bold(), label.bold, (v) =>
        setLabel({ bold: v }),
      )}
      {@render toggle("calendar-year", m.calendar_label_year(), label.year, (v) =>
        setLabel({ year: v }),
      )}
    </div>
  </fieldset>

  <fieldset class="grid gap-2">
    <legend class="mb-2 text-sm font-medium">{m.calendar_preview()}</legend>
    <div class="grid grid-cols-3 gap-3 sm:max-w-md" aria-hidden="true">
      {#each [0, 1, 2] as index (index)}
        <div
          class="relative flex aspect-[210/297] flex-col overflow-hidden rounded-sm border bg-card shadow-xs"
        >
          {#if label.placement === "overlay"}
            <div class="absolute inset-0 bg-muted">
              <div
                class="absolute inset-x-0 bottom-0 h-1/4 bg-linear-to-t from-black/60 to-transparent"
              ></div>
            </div>
            <div
              class="absolute inset-x-0 bottom-[5%] flex justify-center px-1 text-[0.7rem] leading-none"
            >
              <MonthLabel {settings} {index} onPhoto class="justify-center text-center" />
            </div>
          {:else}
            <div class="m-[8%] mb-0 flex-1 rounded-sm bg-muted"></div>
            <div
              class={cn(
                "flex items-center justify-center px-1 leading-none",
                label.placement === "slim" ? "h-[8%] text-[0.65rem]" : "h-[13%] text-[0.8rem]",
              )}
            >
              <MonthLabel {settings} {index} class="justify-center text-center" />
            </div>
          {/if}
        </div>
      {/each}
    </div>
    <p class="text-xs text-muted-foreground">{m.calendar_pdf_note()}</p>
  </fieldset>
</div>

{#snippet toggle(id: string, text: string, checked: boolean, set: (v: boolean) => void)}
  <div class="flex items-center justify-between gap-3 sm:justify-start">
    <Label for={id}>{text}</Label>
    <Switch {id} {checked} onCheckedChange={set} />
  </div>
{/snippet}
