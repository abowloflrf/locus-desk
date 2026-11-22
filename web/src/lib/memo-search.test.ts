import { describe, expect, it } from 'vitest';

import { createMemoSnippet, plainMemoText, type MemoSearchSegment } from './memo-search';

function matches(segments: MemoSearchSegment[]): string[] {
  return segments.filter((segment) => segment.match).map((segment) => segment.text);
}

function text(segments: MemoSearchSegment[]): string {
  return segments.map((segment) => segment.text).join('');
}

describe('plainMemoText', () => {
  it('drops block and inline Markdown markers', () => {
    expect(
      plainMemoText('## Title\n\n- one\n- two\n\n**bold** and [link](https://example.com) `code`'),
    ).toBe('Title one two bold and link code');
  });
});

describe('createMemoSnippet', () => {
  it('highlights every case-insensitive occurrence', () => {
    const segments = createMemoSnippet('Design systems need design tokens.', 'design');
    expect(matches(segments)).toEqual(['Design', 'design']);
    expect(text(segments)).toBe('Design systems need design tokens.');
  });

  it('windows long memos around a distant match', () => {
    const content = `${'filler '.repeat(80)}target phrase ${'tail '.repeat(80)}`;
    const segments = createMemoSnippet(content, 'target phrase');

    expect(matches(segments)).toEqual(['target phrase']);
    expect(segments[0]).toEqual({ text: '…', match: false });
    expect(segments.at(-1)).toEqual({ text: '…', match: false });
    expect(text(segments).length).toBeLessThan(content.length);
  });

  it('treats regular-expression characters literally', () => {
    const segments = createMemoSnippet('Use C++ (beta) today.', 'c++ (beta)');
    expect(matches(segments)).toEqual(['C++ (beta)']);
  });

  it('falls back to the start when Markdown stripping removes the query', () => {
    const segments = createMemoSnippet('## Heading\n\nbody text', '## Heading');
    expect(matches(segments)).toEqual([]);
    expect(text(segments)).toBe('Heading body text');
  });

  it('truncates the fallback snippet when the query is empty', () => {
    const segments = createMemoSnippet('word '.repeat(100), '  ', 40);
    expect(segments).toHaveLength(1);
    expect(segments[0].match).toBe(false);
    expect(text(segments).endsWith('…')).toBe(true);
  });

  it('returns no segments for empty content', () => {
    expect(createMemoSnippet('   ', 'memo')).toEqual([]);
  });
});
