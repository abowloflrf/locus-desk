export interface MemoSearchSegment {
  text: string;
  match: boolean;
}

const DEFAULT_SNIPPET_LENGTH = 220;
const WORD_BREAK_LIMIT = 24;

const blockMarkers = [
  /^\s*(?:`{3,}|~{3,}).*$/gm,
  /^\s{0,3}#{1,6}\s+/gm,
  /^\s{0,3}>\s?/gm,
  /^\s*(?:[-*+]|\d{1,3}[.)])\s+/gm,
  /^\s*([-*_])(?:\s*\1){2,}\s*$/gm,
];

/** Approximates the visible memo text so snippets do not show Markdown markers. */
export function plainMemoText(content: string): string {
  let text = content;
  for (const marker of blockMarkers) text = text.replace(marker, ' ');
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*(?=\S)(.*?\S)\*\*/g, '$1')
    .replace(/__(?=\S)(.*?\S)__/g, '$1')
    .replace(/~~(?=\S)(.*?\S)~~/g, '$1')
    .replace(/(^|[\s(])[*_](?=\S)(.*?\S)[*_](?=$|[\s).,!?:;])/g, '$1$2')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nextSpace(text: string, index: number): number {
  const space = text.indexOf(' ', index);
  return space === -1 || space - index > WORD_BREAK_LIMIT ? index : space + 1;
}

function previousSpace(text: string, index: number): number {
  const space = text.lastIndexOf(' ', index);
  return space === -1 || index - space > WORD_BREAK_LIMIT ? index : space;
}

function truncate(text: string, length: number): string {
  if (text.length <= length) return text;
  return `${text.slice(0, previousSpace(text, length))}…`;
}

/**
 * Builds a short snippet around the first match and marks every occurrence of the query.
 * Falls back to the start of the memo when the query only exists in stripped Markdown syntax.
 */
export function createMemoSnippet(
  content: string,
  query: string,
  length = DEFAULT_SNIPPET_LENGTH,
): MemoSearchSegment[] {
  const text = plainMemoText(content);
  if (!text) return [];

  const needle = query.trim();
  if (!needle) return [{ text: truncate(text, length), match: false }];

  const windowLength = Math.max(length, needle.length + 80);
  const first = new RegExp(escapeRegExp(needle), 'i').exec(text);
  let start = first ? Math.max(0, first.index - Math.floor(windowLength / 3)) : 0;
  let end = Math.min(text.length, start + windowLength);
  if (end === text.length) start = Math.max(0, end - windowLength);
  if (start > 0) start = nextSpace(text, start);
  if (end < text.length) end = previousSpace(text, end);
  if (end <= start) {
    start = 0;
    end = Math.min(text.length, windowLength);
  }

  const window = text.slice(start, end);
  const segments: MemoSearchSegment[] = [];
  if (start > 0) segments.push({ text: '…', match: false });

  const matcher = new RegExp(escapeRegExp(needle), 'gi');
  let cursor = 0;
  for (let match = matcher.exec(window); match; match = matcher.exec(window)) {
    if (match.index > cursor) {
      segments.push({ text: window.slice(cursor, match.index), match: false });
    }
    segments.push({ text: match[0], match: true });
    cursor = match.index + match[0].length;
  }
  if (cursor < window.length) segments.push({ text: window.slice(cursor), match: false });
  if (end < text.length) segments.push({ text: '…', match: false });

  return segments;
}
