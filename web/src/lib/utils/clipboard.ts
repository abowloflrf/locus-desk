let lastAnnouncement = '';

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return legacyCopyText(text);
    }
  }
  return legacyCopyText(text);
}

export function dedupeStatusAnnouncement(message: string): string {
  // VoiceOver skips successive identical messages in the same live region.
  const next = message === lastAnnouncement ? `${message}\u00a0` : message;
  lastAnnouncement = next;
  return next;
}

function legacyCopyText(text: string): boolean {
  if (typeof document.execCommand !== 'function') return false;

  const previousFocus = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  try {
    field.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
}
