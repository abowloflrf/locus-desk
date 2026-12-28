import { request } from './client';

export interface ApiToken {
  uid: string;
  name: string;
  token: string;
  createdAt: string;
}

export const MAX_API_TOKENS = 20;

export function listApiTokens(signal?: AbortSignal): Promise<ApiToken[]> {
  return request('/tokens', { signal });
}

export function createApiToken(name: string, signal?: AbortSignal): Promise<ApiToken> {
  return request('/tokens', { method: 'POST', body: { name }, signal });
}

export function deleteApiToken(uid: string, signal?: AbortSignal): Promise<void> {
  return request(`/tokens/${encodeURIComponent(uid)}`, { method: 'DELETE', signal });
}
