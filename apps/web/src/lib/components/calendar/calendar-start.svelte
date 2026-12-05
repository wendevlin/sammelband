<script lang="ts">
import {
  type CalendarSettings,
  MAX_CALENDAR_YEAR,
  MIN_CALENDAR_YEAR,
  monthName,
} from "@sammelband/shared";
import SimpleSelect from "#lib/components/app/simple-select.svelte";
import { Input } from "#lib/components/ui/input/index.ts";
import { Label } from "#lib/components/ui/label/index.ts";
import { m } from "#lib/paraglide/messages.js";

/** A calendar's first month and year (new calendar dialog, calendar settings). */
let {
  settings,
  onchange,
  idPrefix = "calendar",
}: {
  settings: CalendarSettings;
  onchange: (patch: Pick<CalendarSettings, "startMonth" | "startYear">) => void;
  idPrefix?: string;
} = $props();

const months = $derived(
  Array.from({ length: 12 }, (_, i) => ({
    value: String(i + 1),
    label: monthName(settings.locale, i + 1, "long"),
  })),
);
</script>

<fieldset class="grid gap-2">
  <legend class="mb-2 text-sm font-medium">{m.calendar_start()}</legend>
  <div class="flex flex-wrap gap-3">
    <div class="grid gap-1.5">
      <Label class="text-xs text-muted-foreground">{m.calendar_start_month()}</Label>
      <SimpleSelect
        label={m.calendar_start_month()}
        value={String(settings.startMonth)}
        options={months}
        onchange={(v) => onchange({ startMonth: Number(v), startYear: settings.startYear })}
        class="w-40"
      />
    </div>
    <div class="grid gap-1.5">
      <Label for="{idPrefix}-year" class="text-xs text-muted-foreground"
        >{m.calendar_start_year()}</Label
      >
      <Input
        id="{idPrefix}-year"
        type="number"
        inputmode="numeric"
        class="h-8 w-28"
        min={MIN_CALENDAR_YEAR}
        max={MAX_CALENDAR_YEAR}
        value={settings.startYear}
        onchange={(e) => {
          const year = Math.round(Number(e.currentTarget.value));
          if (year >= MIN_CALENDAR_YEAR && year <= MAX_CALENDAR_YEAR) {
            onchange({ startMonth: settings.startMonth, startYear: year });
          } else {
            e.currentTarget.value = String(settings.startYear);
          }
        }}
      />
    </div>
  </div>
</fieldset>
