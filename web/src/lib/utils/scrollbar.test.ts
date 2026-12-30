import { afterEach, describe, expect, it, vi } from 'vitest';
import { autoHideScrollbar } from './scrollbar';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function createScrollablePane() {
  const pane = document.createElement('div');
  Object.defineProperties(pane, {
    clientHeight: { configurable: true, value: 400 },
    scrollHeight: { configurable: true, value: 1200 },
  });
  vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    right: 320,
    top: 0,
    bottom: 400,
    width: 320,
    height: 400,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  document.body.append(pane);
  return pane;
}

describe('autoHideScrollbar', () => {
  it('stays hidden by default, reveals while scrolling, and hides after idle', () => {
    vi.useFakeTimers();
    const pane = createScrollablePane();
    const cleanup = autoHideScrollbar(pane);

    expect(pane.dataset.scrollbarVisible).toBeUndefined();

    pane.dispatchEvent(new Event('scroll'));
    expect(pane.dataset.scrollbarVisible).toBe('true');

    vi.advanceTimersByTime(899);
    expect(pane.dataset.scrollbarVisible).toBe('true');

    vi.advanceTimersByTime(1);
    expect(pane.dataset.scrollbarVisible).toBeUndefined();

    cleanup?.();
  });

  it('reveals only near the scrollbar edge for mouse pointers and hides on leave', () => {
    const pane = createScrollablePane();
    const cleanup = autoHideScrollbar(pane);
    const pointer = (type: string, clientX: number, pointerType = 'mouse') =>
      Object.assign(new Event(type, { bubbles: true }), { clientX, pointerType });

    pane.dispatchEvent(pointer('pointermove', 200));
    expect(pane.dataset.scrollbarVisible).toBeUndefined();

    pane.dispatchEvent(pointer('pointermove', 312));
    expect(pane.dataset.scrollbarVisible).toBe('true');

    pane.dispatchEvent(pointer('pointermove', 200));
    expect(pane.dataset.scrollbarVisible).toBeUndefined();

    pane.dispatchEvent(pointer('pointermove', 315));
    expect(pane.dataset.scrollbarVisible).toBe('true');

    pane.dispatchEvent(pointer('pointerleave', 330));
    expect(pane.dataset.scrollbarVisible).toBeUndefined();

    cleanup?.();
  });
});
