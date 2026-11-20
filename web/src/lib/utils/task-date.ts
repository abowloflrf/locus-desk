import { getDayOfWeek, parseDate } from '@internationalized/date';
import type { Language } from '../api/settings';
import { translate } from '../locale';

export function taskDateShortcuts(today: string) {
  const date = parseDate(today);
  return {
    today,
    tomorrow: date.add({ days: 1 }).toString(),
    // Target dates are calendar dates in the workspace timezone; weeks end on Sunday.
    thisWeek: date.add({ days: 6 - getDayOfWeek(date, 'en-GB') }).toString(),
  };
}

export function targetDateLabel(
  value: string | null,
  today: string,
  language: Language = 'en',
): string | null {
  if (!value) return null;
  if (value === today) return translate(language, 'Today');
  if (value === taskDateShortcuts(today).tomorrow) return translate(language, 'Tomorrow');
  return new Intl.DateTimeFormat(language, {
    month: 'short',
    day: 'numeric',
    ...(value.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' as const } : {}),
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
}
