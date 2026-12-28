import { request } from './client';

export interface PushStatus {
  vapidPublicKey: string;
  subscriptionCount: number;
}

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface DeliveryReport {
  sent: number;
  failed: number;
  removed: number;
}

export function getPushStatus(signal?: AbortSignal): Promise<PushStatus> {
  return request('/push/status', { signal });
}

export function subscribePush(
  subscription: PushSubscriptionInput,
  signal?: AbortSignal,
): Promise<{ subscriptionCount: number }> {
  return request('/push/subscriptions', { method: 'POST', body: subscription, signal });
}

export function unsubscribePush(
  endpoint: string,
  signal?: AbortSignal,
): Promise<{ subscriptionCount: number }> {
  return request('/push/subscriptions', { method: 'DELETE', body: { endpoint }, signal });
}

export function sendTestPush(signal?: AbortSignal): Promise<DeliveryReport> {
  return request('/push/test', { method: 'POST', signal });
}
