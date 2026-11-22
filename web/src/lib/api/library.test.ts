import { afterEach, describe, expect, it, vi } from 'vitest';

import { listLibraryItems } from './library';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Library API', () => {
  it('serializes list filters using the backend query contract', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(Response.json({ items: [], page: 2, pageSize: 15, total: 0 }));
    vi.stubGlobal('fetch', fetchMock);

    await listLibraryItems({
      page: 2,
      pageSize: 15,
      q: 'design notes',
      read: false,
      starred: true,
      status: 'ARCHIVED',
      tag: 'research',
    });

    const url = new URL(fetchMock.mock.calls[0]![0], window.location.origin);
    expect(url.pathname).toBe('/api/v1/library');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      page: '2',
      page_size: '15',
      q: 'design notes',
      read: 'false',
      starred: 'true',
      status: 'ARCHIVED',
      tag: 'research',
    });
  });
});
