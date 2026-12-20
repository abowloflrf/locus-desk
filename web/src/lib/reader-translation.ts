import type { TranslationSegment } from './api/translations';

export const READER_TRANSLATION_CLASS = 'reader-translation';

export type ReaderTranslationStatus = 'queued' | 'running' | 'done' | 'failed';

export interface ReaderTranslationTask {
  status: ReaderTranslationStatus;
  translation: string | null;
}

export interface ReaderTranslationLabels {
  failed: string;
  translating: string;
}

export interface ReaderTranslationSyncOptions {
  root: HTMLElement;
  manifest: { language: string; segments: readonly Pick<TranslationSegment, 'id'>[] };
  tasks: Record<string, ReaderTranslationTask>;
  labels: ReaderTranslationLabels;
}

export type TranslationFormatTag = 'strong' | 'em';

export type TranslationPart =
  | { type: 'text'; text: string }
  | { type: 'code'; index: number }
  | { type: 'open'; tag: TranslationFormatTag }
  | { type: 'close'; tag: TranslationFormatTag };

export interface ReaderScrollAnchor {
  element: Element;
  offset: number;
}

type TranslationNodeEntry = {
  element: HTMLDivElement;
  body: HTMLDivElement;
  progress: HTMLDivElement;
  progressText: HTMLSpanElement;
  error: HTMLDivElement;
  errorText: HTMLSpanElement;
  source: Element;
  renderedTranslation: string | null;
};

type FocusTarget = {
  segmentId: string;
};

export function findUniqueSegmentElements(
  root: ParentNode,
  segments?: readonly Pick<TranslationSegment, 'id'>[],
): Map<string, Element> {
  const found = new Map<string, Element>();
  const duplicates = new Set<string>();

  for (const element of root.querySelectorAll('[data-segment-id]')) {
    const id = element.getAttribute('data-segment-id')?.trim();
    if (!id) continue;
    if (found.has(id)) duplicates.add(id);
    else found.set(id, element);
  }

  for (const id of duplicates) found.delete(id);
  if (segments) {
    const allowed = new Set(segments.map((segment) => segment.id));
    for (const id of [...found.keys()]) {
      if (!allowed.has(id)) found.delete(id);
    }
  }
  return found;
}

export function inlineCodeTexts(source: Element): string[] {
  return [...source.querySelectorAll('code')]
    .filter(
      (code) =>
        !code.closest('pre,table,.reader-translation') &&
        code.closest('[data-segment-id]') === source,
    )
    .map((code) => code.textContent ?? '');
}

export function parseTranslationPlaceholders(
  translation: string,
  codeCount: number,
): TranslationPart[] | null {
  const parts: TranslationPart[] = [];
  const seen = new Set<number>();
  const openTags: TranslationFormatTag[] = [];
  let cursor = 0;

  for (const match of translation.matchAll(/⟦(\d+)⟧|<(\/)?(strong|b|em|i)>/g)) {
    const start = match.index ?? 0;
    if (start > cursor) {
      parts.push({ type: 'text', text: translation.slice(cursor, start) });
    }
    cursor = start + match[0].length;
    if (match[1] !== undefined) {
      const index = Number(match[1]);
      if (!Number.isInteger(index) || index < 0 || index >= codeCount || seen.has(index)) {
        return null;
      }
      parts.push({ type: 'code', index });
      seen.add(index);
      continue;
    }
    const tag: TranslationFormatTag = match[3] === 'em' || match[3] === 'i' ? 'em' : 'strong';
    if (!match[2]) {
      openTags.push(tag);
      parts.push({ type: 'open', tag });
    } else if (openTags.at(-1) === tag) {
      openTags.pop();
      parts.push({ type: 'close', tag });
    }
  }

  if (cursor < translation.length) {
    parts.push({ type: 'text', text: translation.slice(cursor) });
  }
  while (openTags.length) {
    parts.push({ type: 'close', tag: openTags.pop()! });
  }
  return seen.size === codeCount ? parts : null;
}

export function canRenderTranslation(translation: string, source: Element): boolean {
  if (!translation.trim()) return false;
  return parseTranslationPlaceholders(translation, inlineCodeTexts(source).length) !== null;
}

export function renderTranslationBody(
  body: HTMLElement,
  translation: string,
  codeTexts: readonly string[],
): boolean {
  const parts = parseTranslationPlaceholders(translation, codeTexts.length);
  if (!parts) return false;

  const fragment = document.createDocumentFragment();
  const containers: (DocumentFragment | HTMLElement)[] = [fragment];
  for (const part of parts) {
    const container = containers.at(-1)!;
    if (part.type === 'text') {
      container.append(document.createTextNode(part.text));
    } else if (part.type === 'code') {
      const code = document.createElement('code');
      code.textContent = codeTexts[part.index] ?? '';
      container.append(code);
    } else if (part.type === 'open') {
      const element = document.createElement(part.tag);
      container.append(element);
      containers.push(element);
    } else if (containers.length > 1) {
      containers.pop();
    }
  }
  body.replaceChildren(fragment);
  return true;
}

export class ReaderTranslationView {
  private entries = new Map<string, TranslationNodeEntry>();
  private root: HTMLElement | null = null;

  sync(options: ReaderTranslationSyncOptions): void {
    const { root, manifest, tasks, labels } = options;
    if (this.root !== root) {
      this.entries.clear();
      this.root = root;
    }

    const focus = captureFocusTarget();
    const segments = uniqueManifestSegments(manifest.segments);
    const elements = findUniqueSegmentElements(root, segments);
    const activeIds = new Set<string>();

    for (const segment of segments) {
      const source = elements.get(segment.id);
      const task = tasks[segment.id];
      if (!source || !task || !shouldShowNode(task)) {
        this.removeEntry(segment.id);
        continue;
      }

      const entry = this.ensureEntry(segment.id, source);
      if (!placeTranslationNode(source, entry.element)) {
        this.removeEntry(segment.id);
        continue;
      }

      updateEntry(entry, source, task, manifest.language, labels);
      activeIds.add(segment.id);
    }

    for (const id of [...this.entries.keys()]) {
      if (!activeIds.has(id)) this.removeEntry(id);
    }
    for (const node of root.querySelectorAll<HTMLElement>(`.${READER_TRANSLATION_CLASS}`)) {
      const id = node.dataset.translationFor;
      if (!id || !activeIds.has(id) || this.entries.get(id)?.element !== node) node.remove();
    }

    restoreFocusTarget(focus);
  }

  clear(root?: ParentNode | null): void {
    for (const entry of this.entries.values()) entry.element.remove();
    this.entries.clear();
    const target = root ?? this.root;
    if (target) {
      for (const node of target.querySelectorAll(`.${READER_TRANSLATION_CLASS}`)) node.remove();
    }
    this.root = null;
  }

  private ensureEntry(segmentId: string, source: Element): TranslationNodeEntry {
    const existing = this.entries.get(segmentId);
    if (existing && this.root?.contains(existing.element) && existing.source === source) {
      return existing;
    }
    existing?.element.remove();
    const entry = createEntry(segmentId, source);
    this.entries.set(segmentId, entry);
    return entry;
  }

  private removeEntry(segmentId: string): void {
    const entry = this.entries.get(segmentId);
    if (!entry) return;
    entry.element.remove();
    this.entries.delete(segmentId);
  }
}

export function captureReaderAnchor(
  root: ParentNode | null,
  scrollElement: HTMLElement | null,
  segments?: readonly Pick<TranslationSegment, 'id'>[],
): ReaderScrollAnchor | null {
  if (!root) return null;
  const viewport = scrollViewport(scrollElement);
  if (!viewport) return null;

  for (const element of findUniqueSegmentElements(root, segments).values()) {
    const rect = element.getBoundingClientRect();
    if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
      return { element, offset: rect.top - viewport.top };
    }
  }
  return null;
}

export function restoreReaderAnchor(
  anchor: ReaderScrollAnchor | null,
  scrollElement: HTMLElement | null,
  onBeforeApply?: (targetTop: number) => void,
): number {
  if (!anchor?.element.isConnected) return 0;
  const viewport = scrollViewport(scrollElement);
  if (!viewport) return 0;

  const currentOffset = anchor.element.getBoundingClientRect().top - viewport.top;
  const delta = currentOffset - anchor.offset;
  if (!Number.isFinite(delta) || Math.abs(delta) < 0.5) return 0;

  const currentTop = Math.max(0, scrollElement?.scrollTop ?? window.scrollY);
  let targetTop = Math.max(0, currentTop + delta);
  const maxTop = scrollElement
    ? scrollElement.scrollHeight - scrollElement.clientHeight
    : document.documentElement.scrollHeight - window.innerHeight;
  if (maxTop > 0) targetTop = Math.min(targetTop, maxTop);
  if (Math.abs(targetTop - currentTop) < 0.5) return 0;

  onBeforeApply?.(targetTop);
  if (scrollElement) scrollElement.scrollTop = targetTop;
  else window.scrollTo({ top: targetTop, behavior: 'instant' });
  return targetTop - currentTop;
}

function uniqueManifestSegments(
  segments: readonly Pick<TranslationSegment, 'id'>[],
): Pick<TranslationSegment, 'id'>[] {
  const found = new Map<string, Pick<TranslationSegment, 'id'>>();
  const duplicates = new Set<string>();
  for (const segment of segments) {
    if (found.has(segment.id)) duplicates.add(segment.id);
    else found.set(segment.id, segment);
  }
  for (const id of duplicates) found.delete(id);
  return [...found.values()];
}

function shouldShowNode(task: ReaderTranslationTask): boolean {
  return task.translation !== null || task.status === 'running' || task.status === 'failed';
}

function createEntry(segmentId: string, source: Element): TranslationNodeEntry {
  const element = document.createElement('div');
  element.className = READER_TRANSLATION_CLASS;
  element.dataset.translationFor = segmentId;
  element.dataset.sourceTag = source.tagName.toLowerCase();
  element.tabIndex = -1;

  const body = document.createElement('div');
  body.className = 'reader-translation-body';

  const progress = document.createElement('div');
  progress.className = 'reader-translation-progress';
  const spinner = document.createElement('span');
  spinner.className = 'reader-translation-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  const progressText = document.createElement('span');
  progress.append(spinner, progressText);

  const error = document.createElement('div');
  error.className = 'reader-translation-error';
  const errorText = document.createElement('span');
  error.append(errorText);

  element.append(body, progress, error);
  return {
    element,
    body,
    progress,
    progressText,
    error,
    errorText,
    source,
    renderedTranslation: null,
  };
}

function placeTranslationNode(source: Element, node: HTMLElement): boolean {
  if (source.tagName === 'LI') {
    if (node.parentNode !== source || node !== source.lastChild) source.append(node);
    return true;
  }
  const parent = source.parentNode;
  if (!parent) return false;
  if (node.parentNode !== parent || node.previousSibling !== source) {
    parent.insertBefore(node, source.nextSibling);
  }
  return true;
}

function updateEntry(
  entry: TranslationNodeEntry,
  source: Element,
  task: ReaderTranslationTask,
  language: string,
  labels: ReaderTranslationLabels,
): void {
  entry.element.lang = language;
  entry.element.dataset.translationState = task.status;
  const busy = task.status === 'running';
  entry.element.setAttribute('aria-busy', String(busy));

  const translation = task.translation?.trim() ? task.translation : null;
  let renderValid = true;
  if (translation === null) {
    if (entry.renderedTranslation !== null) {
      entry.body.replaceChildren();
      entry.renderedTranslation = null;
    }
  } else if (entry.renderedTranslation !== translation || entry.source !== source) {
    renderValid = renderTranslationBody(entry.body, translation, inlineCodeTexts(source));
    entry.renderedTranslation = renderValid ? translation : null;
    entry.source = source;
    if (!renderValid) entry.body.replaceChildren();
  }

  const invalid = translation !== null && !renderValid;
  const failed = task.status === 'failed' || invalid;
  const showBody = translation !== null && !invalid;
  const showProgress = task.status === 'running';

  entry.body.hidden = !showBody;
  entry.progress.hidden = !showProgress;
  entry.progressText.textContent = labels.translating;
  entry.error.hidden = !failed;
  entry.errorText.textContent = labels.failed;
}

function captureFocusTarget(): FocusTarget | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  const container = active.closest<HTMLElement>('[data-translation-for]');
  const segmentId = container?.dataset.translationFor;
  if (!container || !segmentId) return null;
  return { segmentId };
}

function restoreFocusTarget(focus: FocusTarget | null): void {
  if (!focus) return;
  const entry = document.querySelector<HTMLElement>(
    `[data-translation-for="${CSS.escape(focus.segmentId)}"]`,
  );
  if (!entry || entry.hidden) return;
  entry.focus({ preventScroll: true });
}

function scrollViewport(scrollElement: HTMLElement | null): {
  top: number;
  bottom: number;
} | null {
  if (scrollElement) {
    const rect = scrollElement.getBoundingClientRect();
    const height = scrollElement.clientHeight || rect.height;
    if (height <= 0) return null;
    return { top: rect.top, bottom: rect.top + height };
  }
  const height = window.innerHeight || document.documentElement.clientHeight;
  if (height <= 0) return null;
  return { top: 0, bottom: height };
}
