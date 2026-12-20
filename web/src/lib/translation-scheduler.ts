import { ApiClientError } from './api/client';
import type {
  TranslationManifest,
  TranslationRequest,
  TranslationResult,
  TranslationSegment,
} from './api/translations';
import { findUniqueSegmentElements } from './reader-translation';

export type TranslationTaskStatus = 'queued' | 'running' | 'done' | 'failed';
export type TranslationPauseReason = 'service' | 'config' | 'rate-limit';

export interface TranslationTask {
  id: string;
  index: number;
  cacheKey: string;
  status: TranslationTaskStatus;
  translation: string | null;
  error: string | null;
}

export interface TranslationSchedulerSnapshot {
  tasks: Record<string, TranslationTask>;
  pendingCount: number;
  failedCount: number;
  paused: boolean;
  pauseReason: TranslationPauseReason | null;
  pauseMessage: string | null;
}

export interface TranslationSchedulerOptions {
  manifest: TranslationManifest;
  getRoot: () => HTMLElement | null;
  scrollElement: HTMLElement | null;
  translate: (input: TranslationRequest, signal: AbortSignal) => Promise<TranslationResult>;
  sessionCache?: ReadonlyMap<string, string>;
  validateTranslation?: (translation: string, segmentId: string) => boolean;
  onChange?: (snapshot: TranslationSchedulerSnapshot) => void;
  onConflict?: () => void;
  onPause?: (snapshot: TranslationSchedulerSnapshot) => void;
}

interface PriorityScore {
  priority: number;
  distance: number;
  index: number;
}

export function createEmptyTranslationSnapshot(): TranslationSchedulerSnapshot {
  return {
    tasks: {},
    pendingCount: 0,
    failedCount: 0,
    paused: false,
    pauseReason: null,
    pauseMessage: null,
  };
}

export class TranslationScheduler {
  private readonly maxConcurrency: number;
  private readonly tasks = new Map<string, TranslationTask>();
  private readonly cacheGroups = new Map<string, string[]>();
  private readonly running = new Map<string, AbortController>();
  private readonly pausedFailures = new Set<string>();
  private priorities = new Map<string, PriorityScore>();
  private observedElements = new Map<string, Element>();
  private observer: IntersectionObserver | null = null;
  private scrollTarget: EventTarget | null = null;
  private refreshFrame: number | null = null;
  private refreshTimeout: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private recoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private paused = false;
  private pauseReason: TranslationPauseReason | null = null;
  private pauseMessage: string | null = null;
  private probeMode = false;

  constructor(private readonly options: TranslationSchedulerOptions) {
    this.maxConcurrency = Math.max(1, Math.floor(options.manifest.maxConcurrency) || 1);
    const cachedByKey = new Map<string, string>();
    for (const segment of options.manifest.segments) {
      if (segment.translation !== null) cachedByKey.set(segment.cacheKey, segment.translation);
    }

    for (const segment of options.manifest.segments) {
      const cached =
        cachedByKey.get(segment.cacheKey) ?? options.sessionCache?.get(segment.cacheKey) ?? null;
      this.tasks.set(segment.id, {
        id: segment.id,
        index: segment.index,
        cacheKey: segment.cacheKey,
        status: cached !== null ? 'done' : 'queued',
        translation: cached,
        error: null,
      });
      const group = this.cacheGroups.get(segment.cacheKey) ?? [];
      group.push(segment.id);
      this.cacheGroups.set(segment.cacheKey, group);
    }
  }

  start(): void {
    if (this.stopped) return;
    this.attachObservers();
    this.observeCurrentElements();
    this.emit();
    this.refresh();
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.recoveryTimer !== null) clearTimeout(this.recoveryTimer);
    this.observer?.disconnect();
    this.observer = null;
    if (this.scrollTarget) {
      this.scrollTarget.removeEventListener('scroll', this.handleViewportChange);
      window.removeEventListener('resize', this.handleViewportChange);
      this.scrollTarget = null;
    }
    if (this.refreshFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.refreshFrame);
    }
    if (this.refreshTimeout !== null) clearTimeout(this.refreshTimeout);
    this.refreshFrame = null;
    this.refreshTimeout = null;
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
  }

  rebind(): void {
    if (this.stopped) return;
    this.observeCurrentElements();
    this.refresh();
  }

  refresh(): void {
    if (this.stopped) return;
    this.priorities = this.computePriorities();
    this.cancelStalePrefetch();
    this.pump();
  }

  resume(): void {
    if (this.stopped || !this.paused) return;
    if (this.recoveryTimer !== null) clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    const requeue = [...this.pausedFailures];
    this.pausedFailures.clear();
    this.paused = false;
    this.pauseReason = null;
    this.pauseMessage = null;
    for (const cacheKey of requeue) {
      for (const task of this.groupTasks(cacheKey)) {
        if (task.status === 'failed') {
          task.status = 'queued';
          task.error = null;
        }
      }
    }
    this.probeMode = true;
    this.emit();
    this.pump();
  }

  snapshot(): TranslationSchedulerSnapshot {
    return this.snapshotState();
  }

  private readonly handleViewportChange = (): void => {
    this.scheduleRefresh();
  };

  private attachObservers(): void {
    this.scrollTarget = this.options.scrollElement ?? window;
    this.scrollTarget.addEventListener('scroll', this.handleViewportChange, { passive: true });
    window.addEventListener('resize', this.handleViewportChange, { passive: true });
    if (typeof IntersectionObserver === 'undefined') return;
    this.observer = new IntersectionObserver(() => this.scheduleRefresh(), {
      root: this.options.scrollElement,
      rootMargin: '50% 0px 150% 0px',
      threshold: [0, 0.25, 0.5, 0.75, 1],
    });
  }

  private observeCurrentElements(): void {
    const root = this.options.getRoot();
    const elements = root
      ? findUniqueSegmentElements(root, this.options.manifest.segments)
      : new Map();
    if (this.observer) {
      for (const element of this.observedElements.values()) this.observer.unobserve(element);
      for (const element of elements.values()) this.observer.observe(element);
    }
    this.observedElements = elements;
  }

  private scheduleRefresh(): void {
    if (this.stopped || this.refreshFrame !== null || this.refreshTimeout !== null) return;
    if (typeof requestAnimationFrame === 'function') {
      this.refreshFrame = requestAnimationFrame(() => {
        this.refreshFrame = null;
        this.refresh();
      });
    } else {
      this.refreshTimeout = setTimeout(() => {
        this.refreshTimeout = null;
        this.refresh();
      }, 16);
    }
  }

  private computePriorities(): Map<string, PriorityScore> {
    const priorities = new Map<string, PriorityScore>();
    const viewport = this.viewport();
    const measured: { segment: TranslationSegment; rect: DOMRect }[] = [];
    let anyLayout = false;

    for (const segment of this.options.manifest.segments) {
      const element = this.observedElements.get(segment.id);
      if (!element) continue;
      const rect = element.getBoundingClientRect();
      if (rect.width !== 0 || rect.height !== 0 || rect.top !== 0 || rect.bottom !== 0) {
        anyLayout = true;
      }
      measured.push({ segment, rect });
    }

    if (!measured.length) return priorities;
    const fallback = !viewport || !anyLayout;

    for (const { segment, rect } of measured) {
      let priority: number | null = null;
      let distance = segment.index;
      if (fallback) {
        if (segment.index >= 8) continue;
        priority = 0;
      } else if (viewport) {
        if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
          priority = 0;
          distance = Math.max(0, rect.top - viewport.top);
        } else if (rect.top >= viewport.bottom) {
          const gap = rect.top - viewport.bottom;
          if (gap <= viewport.height * 1.5) {
            priority = 1;
            distance = gap;
          }
        } else if (rect.bottom <= viewport.top) {
          const gap = viewport.top - rect.bottom;
          if (gap <= viewport.height * 0.5) {
            priority = 2;
            distance = gap;
          }
        }
      }
      if (priority === null) continue;

      const score = { priority, distance, index: segment.index };
      const current = priorities.get(segment.cacheKey);
      if (!current || compareScores(score, current) < 0) priorities.set(segment.cacheKey, score);
    }
    return priorities;
  }

  private viewport(): { top: number; bottom: number; height: number } | null {
    const scrollElement = this.options.scrollElement;
    if (scrollElement) {
      const rect = scrollElement.getBoundingClientRect();
      const height = scrollElement.clientHeight || rect.height;
      if (height <= 0) return null;
      return { top: rect.top, bottom: rect.top + height, height };
    }
    const height = window.innerHeight || document.documentElement.clientHeight;
    if (height <= 0) return null;
    return { top: 0, bottom: height, height };
  }

  private pump(): void {
    if (this.stopped || this.paused) return;
    const limit = this.probeMode ? 1 : this.maxConcurrency;
    while (this.running.size < limit) {
      const cacheKey = this.nextCandidate();
      if (!cacheKey) break;
      this.startGroup(cacheKey);
    }
  }

  private nextCandidate(): string | null {
    let bestKey: string | null = null;
    let bestScore: PriorityScore | null = null;
    for (const [cacheKey, ids] of this.cacheGroups) {
      if (this.running.has(cacheKey)) continue;
      if (!ids.some((id) => this.tasks.get(id)?.status === 'queued')) continue;
      const score = this.priorities.get(cacheKey);
      if (!score) continue;
      if (!bestScore || compareScores(score, bestScore) < 0) {
        bestKey = cacheKey;
        bestScore = score;
      }
    }
    return bestKey;
  }

  private startGroup(cacheKey: string): void {
    const members = this.groupTasks(cacheKey);
    const representative =
      members.find((task) => this.observedElements.has(task.id) && task.status === 'queued') ??
      members.find((task) => task.status === 'queued');
    if (!representative) return;

    const controller = new AbortController();
    this.running.set(cacheKey, controller);
    for (const task of members) {
      task.status = 'running';
      task.error = null;
    }
    this.emit();

    const input: TranslationRequest = {
      contentVersion: this.options.manifest.contentVersion,
      revision: this.options.manifest.revision,
      segmentId: representative.id,
      language: this.options.manifest.language,
    };

    void Promise.resolve()
      .then(() => this.options.translate(input, controller.signal))
      .then(
        (result) => this.handleResult(cacheKey, controller, representative, result),
        (cause) => this.handleFailure(cacheKey, controller, cause),
      );
  }

  private handleResult(
    cacheKey: string,
    controller: AbortController,
    representative: TranslationTask,
    result: TranslationResult,
  ): void {
    if (!this.isCurrentRun(cacheKey, controller)) return;
    this.running.delete(cacheKey);
    if (this.stopped) return;

    if (
      result.contentVersion !== this.options.manifest.contentVersion ||
      result.revision !== this.options.manifest.revision ||
      result.language !== this.options.manifest.language ||
      result.cacheKey !== cacheKey
    ) {
      this.triggerConflict();
      return;
    }
    if (
      result.segmentId !== representative.id ||
      !result.translation.trim() ||
      (this.options.validateTranslation &&
        !this.options.validateTranslation(result.translation, representative.id))
    ) {
      this.failGroup(cacheKey, 'Invalid translation response.');
      if (this.probeMode) this.probeMode = false;
      this.emit();
      this.pump();
      return;
    }

    for (const task of this.groupTasks(cacheKey)) {
      task.translation = result.translation;
      task.status = 'done';
      task.error = null;
    }
    this.probeMode = false;
    this.emit();
    this.pump();
  }

  private handleFailure(cacheKey: string, controller: AbortController, cause: unknown): void {
    if (!this.isCurrentRun(cacheKey, controller)) return;
    this.running.delete(cacheKey);
    if (this.stopped) return;

    const status = errorStatus(cause);
    if (status === 409) {
      this.triggerConflict();
      return;
    }

    const message = cause instanceof Error && cause.message ? cause.message : 'Translation failed.';
    const pauseReason =
      status === 422 ||
      status === 401 ||
      status === 403 ||
      (cause instanceof ApiClientError && cause.code === 'translation_configuration')
        ? 'config'
        : status === 503
          ? 'service'
          : status === 429
            ? 'rate-limit'
            : null;

    this.failGroup(cacheKey, message);
    if (pauseReason) {
      this.paused = true;
      this.pauseReason = pauseReason;
      this.pauseMessage = message;
      this.pausedFailures.add(cacheKey);
      if (pauseReason !== 'config' && this.recoveryTimer === null) {
        this.recoveryTimer = setTimeout(() => this.resume(), 30_000);
      }
      const snapshot = this.emit();
      this.options.onPause?.(snapshot);
      return;
    }

    if (this.probeMode) this.probeMode = false;
    this.emit();
    this.pump();
  }

  private failGroup(cacheKey: string, message: string): void {
    for (const task of this.groupTasks(cacheKey)) {
      task.status = 'failed';
      task.error = message;
    }
  }

  private cancelStalePrefetch(): void {
    if (this.running.size < (this.probeMode ? 1 : this.maxConcurrency)) return;
    const queuedScore = this.bestQueuedScore();
    if (!queuedScore) return;

    for (const [cacheKey, controller] of [...this.running]) {
      const runningScore = this.priorities.get(cacheKey);
      if (runningScore && queuedScore.priority >= runningScore.priority) continue;
      this.running.delete(cacheKey);
      controller.abort();
      for (const task of this.groupTasks(cacheKey)) {
        if (task.status === 'running') {
          task.status = 'queued';
          task.error = null;
        }
      }
    }
    this.emit();
  }

  private bestQueuedScore(): PriorityScore | null {
    let best: PriorityScore | null = null;
    for (const [cacheKey, ids] of this.cacheGroups) {
      if (this.running.has(cacheKey)) continue;
      if (!ids.some((id) => this.tasks.get(id)?.status === 'queued')) continue;
      const score = this.priorities.get(cacheKey);
      if (score && (!best || compareScores(score, best) < 0)) best = score;
    }
    return best;
  }

  private triggerConflict(): void {
    if (this.stopped) return;
    this.stop();
    this.options.onConflict?.();
  }

  private isCurrentRun(cacheKey: string, controller: AbortController): boolean {
    return !this.stopped && this.running.get(cacheKey) === controller;
  }

  private groupTasks(cacheKey: string): TranslationTask[] {
    return (this.cacheGroups.get(cacheKey) ?? [])
      .map((id) => this.tasks.get(id))
      .filter((task): task is TranslationTask => task !== undefined);
  }

  private emit(): TranslationSchedulerSnapshot {
    const snapshot = this.snapshotState();
    this.options.onChange?.(snapshot);
    return snapshot;
  }

  private snapshotState(): TranslationSchedulerSnapshot {
    const tasks: Record<string, TranslationTask> = {};
    const pending = new Set<string>();
    const failed = new Set<string>();
    for (const [id, task] of this.tasks) {
      tasks[id] = { ...task };
      if (
        (task.status === 'queued' && this.priorities.has(task.cacheKey)) ||
        task.status === 'running'
      )
        pending.add(task.cacheKey);
      if (task.status === 'failed') failed.add(task.cacheKey);
    }
    return {
      tasks,
      pendingCount: pending.size,
      failedCount: failed.size,
      paused: this.paused,
      pauseReason: this.pauseReason,
      pauseMessage: this.pauseMessage,
    };
  }
}

function compareScores(left: PriorityScore, right: PriorityScore): number {
  return (
    left.priority - right.priority || left.distance - right.distance || left.index - right.index
  );
}

function errorStatus(cause: unknown): number | null {
  if (cause instanceof ApiClientError) return cause.status;
  if (
    typeof cause === 'object' &&
    cause !== null &&
    'status' in cause &&
    typeof cause.status === 'number'
  ) {
    return cause.status;
  }
  return null;
}
