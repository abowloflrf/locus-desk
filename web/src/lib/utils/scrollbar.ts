import type { Attachment } from 'svelte/attachments';

const IDLE_HIDE_MS = 900;
const EDGE_HIT_PX = 16;

export const autoHideScrollbar: Attachment<HTMLElement> = (node) => {
  let scrolling = false;
  let edgeHovered = false;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  function sync() {
    if (scrolling || edgeHovered) {
      node.dataset.scrollbarVisible = 'true';
    } else {
      delete node.dataset.scrollbarVisible;
    }
  }

  function clearTimer() {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function handleScroll() {
    scrolling = true;
    sync();
    clearTimer();
    hideTimer = setTimeout(() => {
      hideTimer = null;
      scrolling = false;
      sync();
    }, IDLE_HIDE_MS);
  }

  function handlePointerMove(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    if (node.scrollHeight <= node.clientHeight) {
      if (edgeHovered) {
        edgeHovered = false;
        sync();
      }
      return;
    }
    const rect = node.getBoundingClientRect();
    const isRtl = getComputedStyle(node).direction === 'rtl';
    const distanceToEdge = isRtl ? event.clientX - rect.left : rect.right - event.clientX;
    const nextEdgeHovered = distanceToEdge >= 0 && distanceToEdge <= EDGE_HIT_PX;
    if (nextEdgeHovered !== edgeHovered) {
      edgeHovered = nextEdgeHovered;
      sync();
    }
  }

  function handlePointerLeave() {
    if (!edgeHovered) return;
    edgeHovered = false;
    sync();
  }

  node.addEventListener('scroll', handleScroll, { passive: true });
  node.addEventListener('pointermove', handlePointerMove, { passive: true });
  node.addEventListener('pointerleave', handlePointerLeave);

  return () => {
    clearTimer();
    node.removeEventListener('scroll', handleScroll);
    node.removeEventListener('pointermove', handlePointerMove);
    node.removeEventListener('pointerleave', handlePointerLeave);
    delete node.dataset.scrollbarVisible;
  };
};
