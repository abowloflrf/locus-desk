export interface MemoListView {
  query: string;
  tag: string;
  pages: number;
  scrollTop: number;
  focusUid?: string;
  resumeEditUid?: string;
}

export function restoreMemoListPosition(
  root: HTMLElement | undefined,
  scrollTop: number,
  view: MemoListView | undefined,
): void {
  const scroller = root?.closest<HTMLElement>('.workspace-column');
  if (scroller) scroller.scrollTop = scrollTop;
  const uid = view?.focusUid;
  if (!view || !uid) return;
  view.focusUid = undefined;
  if (document.activeElement?.id !== 'main-content') return;
  const row = root?.querySelector(`[data-focus-uid="${CSS.escape(uid)}"]`);
  row
    ?.querySelector<HTMLElement>('[aria-label="More memo actions"]')
    ?.focus({ preventScroll: true });
}
