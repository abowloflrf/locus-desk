import { tick } from 'svelte';
import { get } from 'svelte/store';
import { getLocale } from './locale';
import type { CreateLibraryItemRequest } from './api/types';
import { normalizeCaptureUrl } from './library-capture';
import type LibraryTagEditor from './components/LibraryTagEditor.svelte';

export function createCaptureForm(
  onCreate: (payload: CreateLibraryItemRequest) => Promise<unknown>,
  onSaved?: () => void,
) {
  const { t } = getLocale();
  const capture = $state({
    url: '',
    urlError: null as string | null,
    tagsOpen: false,
    selectedTags: [] as string[],
    tagError: null as string | null,
    submitting: false,
    canReadClipboard: typeof navigator.clipboard?.readText === 'function',
    form: null as HTMLFormElement | null,
    urlInput: null as HTMLInputElement | null,
    tagEditor: null as LibraryTagEditor | null,
  });
  async function toggleTags(): Promise<void> {
    capture.tagsOpen = !capture.tagsOpen;
    if (capture.tagsOpen) {
      await tick();
      capture.tagEditor?.focus();
    }
  }

  function handleUrlInput(): void {
    if (capture.urlError) {
      const trimmed = capture.url.trim();
      if (!trimmed || normalizeCaptureUrl(trimmed)) capture.urlError = null;
    }
  }

  function handleUrlBlur(): void {
    const trimmed = capture.url.trim();
    if (trimmed && !normalizeCaptureUrl(trimmed)) {
      capture.urlError = get(t)('Enter a complete http or https URL.');
    }
  }

  function clearUrl(): void {
    capture.url = '';
    capture.urlError = null;
    capture.urlInput?.focus();
  }

  async function pasteFromClipboard(): Promise<void> {
    if (capture.submitting || !capture.canReadClipboard) return;
    try {
      const pasted = (await navigator.clipboard.readText()).trim();
      if (pasted) {
        capture.url = pasted;
        capture.urlError = normalizeCaptureUrl(pasted)
          ? null
          : get(t)('Enter a complete http or https URL.');
      }
    } catch {
      // Clipboard read may be blocked by browser permissions; focus input for manual paste.
    }
    capture.urlInput?.focus();
  }

  function handleUrlKeydown(event: KeyboardEvent): void {
    if (!event.isComposing && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      capture.form?.requestSubmit();
    }
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (capture.submitting) return;

    const submittedUrl = normalizeCaptureUrl(capture.url);
    if (!submittedUrl) {
      capture.urlError = get(t)('Enter a complete http or https URL.');
      await tick();
      capture.urlInput?.focus();
      return;
    }

    if (capture.tagEditor && !capture.tagEditor.commitTagDraft()) {
      capture.tagsOpen = true;
      await tick();
      capture.tagEditor?.focus();
      return;
    }

    capture.urlError = null;
    capture.tagError = null;
    capture.submitting = true;
    const payload: CreateLibraryItemRequest =
      capture.selectedTags.length > 0
        ? { url: submittedUrl, tags: [...capture.selectedTags] }
        : { url: submittedUrl };

    try {
      await onCreate(payload);
      capture.url = '';
      capture.selectedTags = [];
      capture.tagsOpen = false;
      onSaved?.();
    } catch (cause) {
      capture.urlError = get(t).error(cause, 'Unable to save this link.');
    } finally {
      capture.submitting = false;
    }
  }

  return {
    capture,
    toggleTags,
    handleUrlInput,
    handleUrlBlur,
    handleUrlKeydown,
    clearUrl,
    pasteFromClipboard,
    submit,
  };
}
