import type { Language } from '../api/settings';
import type { Note } from '../api/types';

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();

interface NoteGroup {
  key: string;
  label: string;
  items: Note[];
}

export function groupNotesByMonth(
  notes: Note[],
  timeZone: string,
  language: Language = 'en',
): NoteGroup[] {
  const groups = new Map<string, NoteGroup>();

  for (const note of sortNotesByCreatedAt(notes)) {
    const date = new Date(note.createdAt);
    const key = formatMonthKey(date, timeZone);
    let group = groups.get(key);
    if (!group) {
      group = {
        items: [],
        key,
        label: getFormatter(timeZone, 'month', language).format(date),
      };
      groups.set(key, group);
    }
    group.items.push(note);
  }

  return [...groups.values()];
}

export function sortNotesByCreatedAt(notes: Note[]): Note[] {
  return [...notes].sort(
    (left, right) =>
      right.createdAt.localeCompare(left.createdAt) || right.uid.localeCompare(left.uid),
  );
}

export function formatNoteTimestamp(
  value: string,
  timeZone: string,
  language: Language = 'en',
): string {
  const parts = getFormatter(timeZone, 'timestamp', language).formatToParts(new Date(value));
  const dateTime = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const day =
    language === 'zh-CN'
      ? `${Number(dateTime.month)}月${Number(dateTime.day)}日`
      : `${dateTime.month}/${dateTime.day}`;
  return `${day} · ${dateTime.hour}:${dateTime.minute}`;
}

export function formatCompactDate(
  value: string,
  timeZone: string,
  language: Language = 'en',
): string {
  return getFormatter(timeZone, 'compact', language).format(new Date(value));
}

function getFormatter(
  timeZone: string,
  type: 'compact' | 'month' | 'timestamp',
  language: Language,
): Intl.DateTimeFormat {
  const key = `${timeZone}:${type}:${language}`;
  const cached = dateFormatterCache.get(key);
  if (cached) return cached;

  const formatter = new Intl.DateTimeFormat(
    language,
    type === 'month'
      ? { month: 'long', timeZone, year: 'numeric' }
      : type === 'compact'
        ? { day: 'numeric', month: 'short', timeZone }
        : {
            day: '2-digit',
            hour: '2-digit',
            hourCycle: 'h23',
            minute: '2-digit',
            month: '2-digit',
            timeZone,
          },
  );

  dateFormatterCache.set(key, formatter);
  return formatter;
}

function formatMonthKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    month: '2-digit',
    timeZone,
    year: 'numeric',
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}`;
}
