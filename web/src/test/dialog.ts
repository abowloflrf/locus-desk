import { expect, vi } from 'vitest';

export async function waitForDialog(open: boolean): Promise<void> {
  await vi.waitFor(() =>
    expect(Boolean(document.body.querySelector('[data-slot="alert-dialog-content"]'))).toBe(open),
  );
}

export function installDialogPolyfill(): void {
  Object.defineProperties(HTMLDialogElement.prototype, {
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false;
      },
    },
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    },
  });
}

export function uninstallDialogPolyfill(): void {
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
}
