import { request } from './client';

export interface AiSettings {
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  autoSummarize: boolean;
}

export function getAiSettings(signal?: AbortSignal): Promise<AiSettings> {
  return request('/settings/ai', { signal });
}

export function saveAiSettings(
  settings: { baseUrl: string; model: string; apiKey?: string; autoSummarize?: boolean },
  signal?: AbortSignal,
): Promise<AiSettings> {
  return request('/settings/ai', { method: 'PUT', body: settings, signal });
}

export function testAiSettings(
  settings: { baseUrl: string; model: string; apiKey?: string; autoSummarize?: boolean },
  signal?: AbortSignal,
): Promise<{ elapsedMs: number }> {
  return request('/settings/ai/test', { method: 'POST', body: settings, signal });
}

export type Language = 'zh-CN' | 'en';

interface GeneralSettings {
  language: Language;
}

export function getGeneralSettings(signal?: AbortSignal): Promise<GeneralSettings> {
  return request('/settings/general', { signal });
}

export function saveGeneralSettings(
  settings: GeneralSettings,
  signal?: AbortSignal,
): Promise<GeneralSettings> {
  return request('/settings/general', { method: 'PUT', body: settings, signal });
}
