<script lang="ts">
import {
  CALENDAR_LOCALES,
  type CalendarLocale,
  type CalendarSettings,
  calendarMonth,
  type MonthLabelStyle,
  monthName,
} from "@sammelband/shared";
import { calendarLocaleLabel } from "#lib/calendar.ts";
import SimpleSelect from "#lib/components/app/simple-select.svelte";
import { Label } from "#lib/components/ui/label/index.ts";
import { Switch } from "#lib/components/ui/switch/index.ts";
import { m } from "#lib/paraglide/messages.js";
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
          class="flex aspect-[210/297] flex-col overflow-hidden rounded-sm border bg-card shadow-xs"
        >
          <div class="m-[8%] mb-0 flex-1 rounded-sm bg-muted"></div>
          <div class="flex h-[13%] items-center justify-center px-1 text-[0.8rem] leading-none">
            <MonthLabel {settings} {index} class="justify-center text-center" />
          </div>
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
