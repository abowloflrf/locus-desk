import { request } from './client';

export interface TranslationSegment {
  id: string;
  index: number;
  kind: string;
  cacheKey: string;
  translation: string | null;
}

interface TranslationVersion {
  contentVersion: number;
  revision: string;
  language: string;
}

export interface TranslationManifest extends TranslationVersion {
  maxConcurrency: number;
  segments: TranslationSegment[];
}

export interface TranslationRequest extends TranslationVersion {
  segmentId: string;
}

export interface TranslationResult extends TranslationVersion {
  segmentId: string;
  cacheKey: string;
  translation: string;
  cached: boolean;
}

export function getTranslations(
  uid: string,
  language: string,
  signal?: AbortSignal,
): Promise<TranslationManifest> {
  return request(
    `/library/${encodeURIComponent(uid)}/translations?language=${encodeURIComponent(language)}`,
    { signal },
  );
}

export function translateSegment(
  uid: string,
  input: TranslationRequest,
  signal?: AbortSignal,
): Promise<TranslationResult> {
  return request(`/library/${encodeURIComponent(uid)}/translations`, {
    method: 'POST',
    body: input,
    signal,
  });
}
