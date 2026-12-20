import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  canRenderTranslation,
  captureReaderAnchor,
  findUniqueSegmentElements,
  parseTranslationPlaceholders,
  ReaderTranslationView,
  renderTranslationBody,
  restoreReaderAnchor,
} from './reader-translation';

afterEach(() => {
  document.body.replaceChildren();
});

describe('reader translation DOM', () => {
  it('skips missing, duplicate, and unknown segment markers', () => {
    const root = document.createElement('article');
    root.innerHTML =
      '<p data-segment-id="s1">First</p><p data-segment-id="s1">Duplicate</p><p data-segment-id="s2">Second</p><p data-segment-id="s3">Unknown</p>';

    const elements = findUniqueSegmentElements(root, [{ id: 's1' }, { id: 's2' }]);
    expect(elements.has('s1')).toBe(false);
    expect(elements.get('s2')?.textContent).toBe('Second');
    expect(elements.has('s3')).toBe(false);
  });

  it('restores inline code placeholders from DOM order without injecting HTML', () => {
    const codes = ['Set', '<script>alert(1)</script>'];
    const body = document.createElement('div');

    expect(renderTranslationBody(body, '把 ⟦1⟧ 中的 ⟦0⟧ 保留 & <b>raw</b>', codes)).toBe(true);
    expect([...body.querySelectorAll('code')].map((code) => code.textContent)).toEqual([
      codes[1],
      codes[0],
    ]);
    expect(body.querySelector('script, b')).toBeNull();
    expect(body.querySelector('strong')?.textContent).toBe('raw');
    expect(body.textContent).toContain('& raw');

    expect(parseTranslationPlaceholders('⟦0⟧ ⟦2⟧', 2)).toBeNull();
    expect(parseTranslationPlaceholders('⟦0⟧ ⟦0⟧', 2)).toBeNull();
    expect(parseTranslationPlaceholders('missing', 1)).toBeNull();
    expect(canRenderTranslation('no placeholders', document.createElement('p'))).toBe(true);

    expect(renderTranslationBody(body, '<strong>加粗 ⟦0⟧</strong> <em>斜体</em>', ['code'])).toBe(
      true,
    );
    expect(body.querySelector('strong')?.textContent).toBe('加粗 code');
    expect(body.querySelector('em')?.textContent).toBe('斜体');
  });

  it('places translations safely with matching typography and no per-paragraph actions', () => {
    const root = document.createElement('article');
    root.innerHTML =
      '<h2 data-segment-id="s0">Cache <code>KV</code></h2><p data-segment-id="s1">Running</p><ul><li data-segment-id="s2">Failed item</li></ul><p data-segment-id="s3">Queued</p>';
    document.body.append(root);
    const view = new ReaderTranslationView();
    const manifest = {
      language: 'zh-CN',
      segments: ['s0', 's1', 's2', 's3'].map((id) => ({ id })),
    };

    view.sync({
      root,
      manifest,
      tasks: {
        s0: { status: 'done', translation: '<strong>缓存 ⟦0⟧</strong>' },
        s1: { status: 'running', translation: null },
        s2: { status: 'failed', translation: null },
        s3: { status: 'queued', translation: null },
      },
      labels: {
        failed: 'Translation failed',
        translating: 'Translating…',
      },
    });

    const heading = root.querySelector('h2')!;
    const headingTranslation = heading.nextElementSibling as HTMLElement;
    expect(headingTranslation.dataset.translationFor).toBe('s0');
    expect(headingTranslation.dataset.sourceTag).toBe('h2');
    expect(headingTranslation.lang).toBe('zh-CN');
    expect(headingTranslation.querySelector('code')?.textContent).toBe('KV');
    expect(headingTranslation.querySelector('strong')?.textContent).toContain('缓存');
    expect(heading.querySelector('[data-translation-for]')).toBeNull();

    const running = root.querySelector('[data-translation-for="s1"]')!;
    expect(running.textContent).toContain('Translating…');
    expect(running.querySelector('.reader-translation-error')?.hasAttribute('hidden')).toBe(true);

    const listItem = root.querySelector('li')!;
    const failed = listItem.querySelector<HTMLElement>('[data-translation-for="s2"]')!;
    expect(failed.textContent).toContain('Translation failed');
    expect(failed.querySelector('button')).toBeNull();
    expect(listItem.contains(failed)).toBe(true);
    expect(root.querySelector('[data-translation-for="s3"]')).toBeNull();

    view.sync({
      root,
      manifest,
      tasks: {
        s0: { status: 'done', translation: '<strong>缓存 ⟦0⟧</strong>' },
        s1: { status: 'done', translation: 'Done' },
        s2: { status: 'failed', translation: 'Old' },
        s3: { status: 'queued', translation: null },
      },
      labels: {
        failed: 'Translation failed',
        translating: 'Translating…',
      },
    });

    const failedWithOld = root.querySelector<HTMLElement>('[data-translation-for="s2"]')!;
    expect(failedWithOld.querySelector('.reader-translation-body')?.textContent).toBe('Old');
    expect(failedWithOld.querySelector('.reader-translation-error')?.textContent).toContain(
      'Translation failed',
    );

    const done = root.querySelector<HTMLElement>('[data-translation-for="s1"]')!;
    expect(done.querySelector('button')).toBeNull();
  });

  it('compensates only the remaining scroll offset after layout changes', () => {
    const scrollElement = document.createElement('div');
    const root = document.createElement('article');
    scrollElement.append(root);
    document.body.append(scrollElement);
    Object.defineProperties(scrollElement, {
      clientHeight: { configurable: true, value: 600 },
      scrollHeight: { configurable: true, value: 2000 },
      scrollTop: { configurable: true, writable: true, value: 100 },
    });
    vi.spyOn(scrollElement, 'getBoundingClientRect').mockReturnValue(rect(0, 600));

    const source = document.createElement('p');
    source.dataset.segmentId = 's1';
    root.append(source);
    let sourceTop = 20;
    vi.spyOn(source, 'getBoundingClientRect').mockImplementation(() => rect(sourceTop, 40));

    const anchor = captureReaderAnchor(root, scrollElement, [{ id: 's1' }]);
    expect(anchor?.offset).toBe(20);

    sourceTop = 64;
    const onBeforeApply = vi.fn();
    expect(restoreReaderAnchor(anchor, scrollElement, onBeforeApply)).toBe(44);
    expect(onBeforeApply).toHaveBeenCalledWith(144);
    expect(scrollElement.scrollTop).toBe(144);

    sourceTop = 20;
    expect(restoreReaderAnchor(anchor, scrollElement)).toBe(0);
    expect(scrollElement.scrollTop).toBe(144);
  });
});

function rect(top: number, height: number): DOMRect {
  return {
    bottom: top + height,
    height,
    left: 0,
    right: 500,
    top,
    width: 500,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}
