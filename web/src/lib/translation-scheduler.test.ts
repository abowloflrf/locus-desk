import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApiClientError } from './api/client';
import type {
  TranslationManifest,
  TranslationRequest,
  TranslationResult,
  TranslationSegment,
} from './api/translations';
import { TranslationScheduler, type TranslationSchedulerOptions } from './translation-scheduler';

const schedulers: TranslationScheduler[] = [];

afterEach(() => {
  for (const scheduler of schedulers.splice(0)) scheduler.stop();
  document.body.replaceChildren();
});

describe('TranslationScheduler', () => {
  it('prioritizes visible segments, deduplicates cache keys, and limits concurrency', async () => {
    const pending: PendingCall[] = [];
    const translate = vi.fn((input: TranslationRequest, signal: AbortSignal) => {
      const call = createPendingCall(input, signal);
      pending.push(call);
      return call.promise;
    });
    const manifest = createManifest(1, [
      segment('s0', 0, 'k0'),
      segment('s1', 1, 'k1'),
      segment('s2', 2, 'k0'),
      segment('s3', 3, 'k2'),
      segment('s4', 4, 'k3'),
    ]);
    const scheduler = createScheduler(
      manifest,
      { s0: 10, s1: 700, s2: 720, s3: -100, s4: 3000 },
      translate,
    );

    scheduler.start();
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(1));
    expect(pending[0]?.input.segmentId).toBe('s0');
    pending[0]!.resolve(resultFor(pending[0]!.input, 'k0', 'Zero'));

    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(2));
    expect(pending[1]?.input.segmentId).toBe('s1');
    pending[1]!.resolve(resultFor(pending[1]!.input, 'k1', 'One'));

    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(3));
    expect(pending[2]?.input.segmentId).toBe('s3');
    pending[2]!.resolve(resultFor(pending[2]!.input, 'k2', 'Three'));

    await vi.waitFor(() => {
      const snapshot = scheduler.snapshot();
      expect(snapshot.tasks.s3?.status).toBe('done');
      expect(snapshot.tasks.s0?.translation).toBe('Zero');
      expect(snapshot.tasks.s2?.translation).toBe('Zero');
      expect(snapshot.tasks.s4?.status).toBe('queued');
    });
    expect(translate).toHaveBeenCalledTimes(3);
  });

  it('pauses on 503 and admits one probe when resumed', async () => {
    const pending: PendingCall[] = [];
    const translate = vi.fn((input: TranslationRequest, signal: AbortSignal) => {
      const call = createPendingCall(input, signal);
      pending.push(call);
      return call.promise;
    });
    const manifest = createManifest(2, [
      segment('s0', 0, 'k0'),
      segment('s1', 1, 'k1'),
      segment('s2', 2, 'k2'),
      segment('s3', 3, 'k3'),
    ]);
    const scheduler = createScheduler(manifest, { s0: 10, s1: 60, s2: 110, s3: 160 }, translate);

    scheduler.start();
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(2));
    pending[0]!.reject(
      new ApiClientError(
        503,
        'translation_paused',
        'The translation service is temporarily paused. Try again shortly.',
      ),
    );
    pending[1]!.resolve(resultFor(pending[1]!.input, 'k1', 'One'));
    await vi.waitFor(() => expect(scheduler.snapshot().paused).toBe(true));
    expect(scheduler.snapshot().pauseReason).toBe('service');
    expect(translate).toHaveBeenCalledTimes(2);

    scheduler.resume();
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(3));
    await Promise.resolve();
    expect(translate).toHaveBeenCalledTimes(3);

    pending[2]!.resolve(resultFor(pending[2]!.input, 'k0', 'Zero'));
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(5));
  });

  it('stops and reports a conflict when the backend returns 409', async () => {
    const pending: PendingCall[] = [];
    const translate = vi.fn((input: TranslationRequest, signal: AbortSignal) => {
      const call = createPendingCall(input, signal);
      pending.push(call);
      return call.promise;
    });
    const onConflict = vi.fn();
    const manifest = createManifest(2, [segment('s0', 0, 'k0'), segment('s1', 1, 'k1')]);
    const scheduler = createScheduler(manifest, { s0: 10, s1: 60 }, translate, { onConflict });

    scheduler.start();
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(2));
    pending[0]!.reject(new ApiClientError(409, 'conflict', 'Article changed. Reload.'));

    await vi.waitFor(() => expect(onConflict).toHaveBeenCalledOnce());
    expect(pending[1]?.signal.aborted).toBe(true);
  });
});

interface PendingCall {
  input: TranslationRequest;
  signal: AbortSignal;
  promise: Promise<TranslationResult>;
  resolve: (value: TranslationResult) => void;
  reject: (cause: unknown) => void;
}

function createPendingCall(input: TranslationRequest, signal: AbortSignal): PendingCall {
  let resolve!: (value: TranslationResult) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<TranslationResult>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { input, signal, promise, resolve, reject };
}

function segment(
  id: string,
  index: number,
  cacheKey: string,
  translation: string | null = null,
): TranslationSegment {
  return { id, index, kind: 'paragraph', cacheKey, translation };
}

function createManifest(
  maxConcurrency: number,
  segments: TranslationSegment[],
): TranslationManifest {
  return {
    contentVersion: 3,
    revision: 'rev-1',
    language: 'zh-CN',
    maxConcurrency,
    segments,
  };
}

function resultFor(
  input: TranslationRequest,
  cacheKey: string,
  translation: string,
): TranslationResult {
  return {
    segmentId: input.segmentId,
    contentVersion: input.contentVersion,
    revision: input.revision,
    language: input.language,
    cacheKey,
    translation,
    cached: false,
  };
}

function createScheduler(
  manifest: TranslationManifest,
  tops: Record<string, number>,
  translate: (input: TranslationRequest, signal: AbortSignal) => Promise<TranslationResult>,
  extra: Pick<TranslationSchedulerOptions, 'onConflict' | 'onChange'> = {},
): TranslationScheduler {
  const scrollElement = document.createElement('div');
  const root = document.createElement('article');
  scrollElement.append(root);
  document.body.append(scrollElement);
  Object.defineProperties(scrollElement, {
    clientHeight: { configurable: true, value: 600 },
    scrollHeight: { configurable: true, value: 4000 },
    scrollTop: { configurable: true, writable: true, value: 0 },
  });
  vi.spyOn(scrollElement, 'getBoundingClientRect').mockReturnValue(rect(0, 600));

  for (const segment of manifest.segments) {
    const element = document.createElement('p');
    element.dataset.segmentId = segment.id;
    vi.spyOn(element, 'getBoundingClientRect').mockImplementation(() =>
      rect(tops[segment.id] ?? 0, 40),
    );
    root.append(element);
  }

  const scheduler = new TranslationScheduler({
    manifest,
    getRoot: () => root,
    scrollElement,
    translate,
    ...extra,
  });
  schedulers.push(scheduler);
  return scheduler;
}

function rect(top: number, height: number): DOMRect {
  return {
    bottom: top + height,
    height,
    left: 0,
    right: 800,
    top,
    width: 800,
    x: 0,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}
