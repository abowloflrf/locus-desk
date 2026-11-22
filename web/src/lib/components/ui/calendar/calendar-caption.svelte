<script lang="ts">
  import type { DateValue } from '@internationalized/date';
  import CalendarMonthSelect from './calendar-month-select.svelte';
  import CalendarYearSelect from './calendar-year-select.svelte';
  import type { ComponentProps } from 'svelte';

  let {
    months,
    monthFormat,
    years,
    yearFormat,
    month,
    placeholder = $bindable(),
    monthIndex = 0,
  }: {
    months: ComponentProps<typeof CalendarMonthSelect>['months'];
    monthFormat: ComponentProps<typeof CalendarMonthSelect>['monthFormat'];
    years: ComponentProps<typeof CalendarYearSelect>['years'];
    yearFormat: ComponentProps<typeof CalendarYearSelect>['yearFormat'];
    month: DateValue;
    placeholder: DateValue | undefined;
    monthIndex: number;
  } = $props();
</script>

<CalendarMonthSelect
  {months}
  {monthFormat}
  value={month.month}
  onchange={(e) => {
    if (!placeholder) return;
    const v = Number.parseInt(e.currentTarget.value);
    const newPlaceholder = placeholder.set({ month: v });
    placeholder = newPlaceholder.subtract({ months: monthIndex });
  }}
/>
<CalendarYearSelect {years} {yearFormat} value={month.year} />
