import { request } from './client';
import type { StaticMessageKey } from '$lib/messages';

export interface TranslationSettingsValues {
  baseUrl: string;
  model: string;
  maxConcurrency: number;
  timeoutSeconds: number;
}

export const DEFAULT_TRANSLATION_SETTINGS: TranslationSettingsValues = {
  baseUrl: 'http://127.0.0.1:8080/v1',
  model: 'local',
  maxConcurrency: 2,
  timeoutSeconds: 120,
};

export interface TranslationSettings extends TranslationSettingsValues {
  hasApiKey: boolean;
}

export interface TranslationSettingsInput extends TranslationSettingsValues {
  apiKey?: string;
}

export interface TranslationModelsRequest {
  baseUrl: string;
  apiKey?: string;
}

export type NumericFieldName = 'maxConcurrency' | 'timeoutSeconds';

export type TranslationFieldName = 'baseUrl' | 'model' | 'apiKey' | NumericFieldName;

export type TranslationDraft = Record<TranslationFieldName, string>;

export interface NumericFieldConfig {
  key: NumericFieldName;
  id: string;
  label: StaticMessageKey;
  min: number;
  max: number;
  integer?: boolean;
}

export const BASIC_NUMERIC_FIELDS: readonly NumericFieldConfig[] = [
  {
    key: 'maxConcurrency',
    id: 'translation-max-concurrency',
    label: 'Max concurrency',
    min: 1,
    max: 32,
    integer: true,
  },
  {
    key: 'timeoutSeconds',
    id: 'translation-timeout-seconds',
    label: 'Request timeout (s)',
    min: 1,
    max: 300,
    integer: true,
  },
];

const NUMERIC_FIELDS = BASIC_NUMERIC_FIELDS;

const CONTROL_PATTERN = /[\x00-\x1f\x7f-\x9f]/;

export function emptyTranslationDraft(): TranslationDraft {
  return {
    baseUrl: '',
    model: '',
    apiKey: '',
    maxConcurrency: '',
    timeoutSeconds: '',
  };
}

export function draftFromSettings(settings: TranslationSettingsValues): TranslationDraft {
  const draft = emptyTranslationDraft();
  draft.baseUrl = settings.baseUrl;
  draft.model = settings.model;
  for (const field of NUMERIC_FIELDS) {
    draft[field.key] = String(settings[field.key]);
  }
  return draft;
}

export function draftIsDirty(draft: TranslationDraft, saved: TranslationSettings): boolean {
  if (normalizedBaseUrl(draft.baseUrl) !== saved.baseUrl) return true;
  if (draft.model.trim() !== saved.model || draft.apiKey.trim() !== '') return true;
  return NUMERIC_FIELDS.some((field) => {
    const trimmed = draft[field.key].trim();
    return !trimmed || Number(trimmed) !== saved[field.key];
  });
}

export interface TranslationValidationResult {
  input: TranslationSettingsInput | null;
  errors: Partial<Record<TranslationFieldName, StaticMessageKey>>;
}

export function validateTranslationDraft(draft: TranslationDraft): TranslationValidationResult {
  const errors: Partial<Record<TranslationFieldName, StaticMessageKey>> = {};
  const baseUrl = normalizedBaseUrl(draft.baseUrl);
  if (!validBaseUrl(baseUrl)) {
    errors.baseUrl =
      'Use an HTTP or HTTPS base URL without credentials, query parameters, or fragments.';
  }
  if (
    !draft.model.trim() ||
    new TextEncoder().encode(draft.model.trim()).length > 200 ||
    CONTROL_PATTERN.test(draft.model)
  ) {
    errors.model = 'Enter a model name of up to 200 bytes without control characters.';
  }
  if (
    new TextEncoder().encode(draft.apiKey.trim()).length > 8192 ||
    CONTROL_PATTERN.test(draft.apiKey.trim())
  ) {
    errors.apiKey = 'Enter a valid API key without control characters.';
  }

  const numbers = {} as Record<NumericFieldName, number | null>;
  for (const field of NUMERIC_FIELDS) {
    const parsed = parseNumericField(field, draft[field.key]);
    if (parsed.valid) numbers[field.key] = parsed.value;
    else errors[field.key] = numericError(field);
  }

  if (Object.keys(errors).length) return { input: null, errors };
  const apiKey = draft.apiKey.trim();
  return {
    errors,
    input: {
      baseUrl,
      model: draft.model.trim(),
      ...(apiKey ? { apiKey } : {}),
      maxConcurrency: numbers.maxConcurrency!,
      timeoutSeconds: numbers.timeoutSeconds!,
    },
  };
}

export function modelsRequestFromDraft(draft: TranslationDraft): {
  input: TranslationModelsRequest | null;
  errors: Partial<Record<'baseUrl' | 'apiKey', StaticMessageKey>>;
} {
  const errors: Partial<Record<'baseUrl' | 'apiKey', StaticMessageKey>> = {};
  const baseUrl = normalizedBaseUrl(draft.baseUrl);
  if (!validBaseUrl(baseUrl)) {
    errors.baseUrl =
      'Use an HTTP or HTTPS base URL without credentials, query parameters, or fragments.';
  }
  const apiKey = draft.apiKey.trim();
  if (
    new TextEncoder().encode(apiKey).length > 8192 ||
    CONTROL_PATTERN.test(apiKey)
  ) {
    errors.apiKey = 'Enter a valid API key without control characters.';
  }
  if (Object.keys(errors).length) return { input: null, errors };
  return {
    input: { baseUrl, ...(apiKey ? { apiKey } : {}) },
    errors,
  };
}

function normalizedBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function validBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      Boolean(url.host) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      new TextEncoder().encode(value).length <= 2048
    );
  } catch {
    return false;
  }
}

function parseNumericField(
  field: NumericFieldConfig,
  raw: string,
): { valid: boolean; value: number | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, value: null };
  if (field.integer && !/^-?\d+$/.test(trimmed)) return { valid: false, value: null };
  const parsed = Number(trimmed);
  const valid =
    Number.isFinite(parsed) &&
    parsed >= field.min &&
    parsed <= field.max &&
    (!field.integer || Number.isSafeInteger(parsed));
  return { valid, value: valid ? parsed : null };
}

function numericError(field: NumericFieldConfig): StaticMessageKey {
  return field.integer
    ? 'Enter a whole number within the allowed range.'
    : 'Enter a number within the allowed range.';
}

export function getTranslationSettings(signal?: AbortSignal): Promise<TranslationSettings | null> {
  return request('/settings/translation', { signal });
}

export function saveTranslationSettings(
  settings: TranslationSettingsInput,
  signal?: AbortSignal,
): Promise<TranslationSettings> {
  return request('/settings/translation', { method: 'PUT', body: settings, signal });
}

export function testTranslationSettings(
  settings: TranslationSettingsInput,
  signal?: AbortSignal,
): Promise<{ latencyMs: number }> {
  return request('/settings/translation/test', { method: 'POST', body: settings, signal });
}

export function getTranslationModels(
  input: TranslationModelsRequest,
  signal?: AbortSignal,
): Promise<{ models: string[] }> {
  return request('/settings/translation/models', { method: 'POST', body: input, signal });
}
