<script lang="ts">
  import Bell from '@lucide/svelte/icons/bell';
  import BellOff from '@lucide/svelte/icons/bell-off';
  import Send from '@lucide/svelte/icons/send';
  import { onMount } from 'svelte';
  import { getPushStatus, sendTestPush, subscribePush, unsubscribePush } from '../api/push';
  import { getLocale, type UiError } from '../locale';
  import type { StaticMessageKey } from '../messages';
  import StatusMessage from './StatusMessage.svelte';
  import { Button } from './ui/button';
  import * as Field from './ui/field';
  import { Spinner } from './ui/spinner';

  const { t } = getLocale();

  type SupportState = 'checking' | 'ios-install-required' | 'unsupported' | 'supported';

  let support = $state<SupportState>('checking');
  let permission = $state<NotificationPermission>('default');
  let vapidPublicKey = $state<string | null>(null);
  let subscriptionCount = $state(0);
  let deviceSubscribed = $state(false);
  let loading = $state(false);
  let busy = $state(false);
  let testing = $state(false);
  let failure = $state<UiError | null>(null);
  let notice = $state<StaticMessageKey | null>(null);

  const controller = new AbortController();
  const error = $derived(failure && $t.error(failure.cause, failure.fallback));

  function isIosDevice(): boolean {
    return (
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
  }

  function isStandaloneMode(): boolean {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true)
    );
  }

  function base64UrlToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
    const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
    const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(base64);
    const bytes = new Uint8Array(new ArrayBuffer(binary.length));
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function subscriptionMatchesKey(
    subscription: PushSubscription,
    expectedKey: Uint8Array,
  ): boolean {
    const currentKey = subscription.options?.applicationServerKey;
    if (!currentKey) return true;
    const actual = new Uint8Array(currentKey);
    if (actual.length !== expectedKey.length) return false;
    for (let index = 0; index < actual.length; index += 1) {
      if (actual[index] !== expectedKey[index]) return false;
    }
    return true;
  }

  onMount(() => {
    if (isIosDevice() && !isStandaloneMode()) {
      support = 'ios-install-required';
      return () => controller.abort();
    }
    if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) {
      support = 'unsupported';
      return () => controller.abort();
    }
    support = 'supported';
    permission = Notification.permission;
    void load();
    return () => controller.abort();
  });

  async function load() {
    loading = true;
    failure = null;
    try {
      const [status, registration] = await Promise.all([
        getPushStatus(controller.signal),
        navigator.serviceWorker.getRegistration(),
      ]);
      vapidPublicKey = status.vapidPublicKey;
      subscriptionCount = status.subscriptionCount;
      const existing = await registration?.pushManager?.getSubscription();
      const expectedKey = base64UrlToUint8Array(status.vapidPublicKey);
      deviceSubscribed = Boolean(
        existing && status.subscriptionCount > 0 && subscriptionMatchesKey(existing, expectedKey),
      );
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to load notification settings.' };
      }
    } finally {
      loading = false;
    }
  }

  async function ensureRegistration(): Promise<ServiceWorkerRegistration> {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing) return existing;
    await navigator.serviceWorker.register(`${import.meta.env.BASE_URL}service-worker.js`);
    return navigator.serviceWorker.ready;
  }

  async function enableNotifications() {
    if (busy || testing) return;
    busy = true;
    failure = null;
    notice = null;
    try {
      // Request permission directly inside the click handler as required by iOS Safari.
      const result = await Notification.requestPermission();
      permission = result;
      if (result !== 'granted') {
        failure = {
          cause: null,
          fallback:
            result === 'denied'
              ? 'Notifications are blocked. Enable them in browser or iOS Settings.'
              : 'Notification permission was not granted.',
        };
        return;
      }

      const publicKey = vapidPublicKey ?? (await getPushStatus(controller.signal)).vapidPublicKey;
      vapidPublicKey = publicKey;

      const registration = await ensureRegistration();
      const expectedKey = base64UrlToUint8Array(publicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (subscription && !subscriptionMatchesKey(subscription, expectedKey)) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedKey,
      });

      const json = subscription.toJSON();
      const p256dh = json.keys?.p256dh;
      const auth = json.keys?.auth;
      if (!subscription.endpoint || !p256dh || !auth) {
        throw new Error('Unable to read push subscription keys.');
      }

      const saved = await subscribePush(
        { endpoint: subscription.endpoint, p256dh, auth },
        controller.signal,
      );
      subscriptionCount = saved.subscriptionCount;
      deviceSubscribed = true;
      notice = 'Push notifications enabled on this device.';
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to enable push notifications.' };
      }
    } finally {
      busy = false;
    }
  }

  async function disableNotifications() {
    if (busy || testing) return;
    busy = true;
    failure = null;
    notice = null;
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const existing = await registration?.pushManager?.getSubscription();
      if (existing) {
        const endpoint = existing.endpoint;
        await existing.unsubscribe();
        const updated = await unsubscribePush(endpoint, controller.signal);
        subscriptionCount = updated.subscriptionCount;
      }
      deviceSubscribed = false;
      notice = 'Push notifications disabled on this device.';
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to disable push notifications.' };
      }
    } finally {
      busy = false;
    }
  }

  async function testNotification() {
    if (busy || testing) return;
    testing = true;
    failure = null;
    notice = null;
    try {
      await sendTestPush(controller.signal);
      notice = 'Test notification sent.';
    } catch (cause) {
      if (!controller.signal.aborted) {
        failure = { cause, fallback: 'Unable to send test notification.' };
      }
    } finally {
      testing = false;
    }
  }
</script>

<Field.Field class="sm:grid sm:grid-cols-[1fr_auto] sm:items-center sm:gap-x-6">
  <Field.Title class="font-semibold" id="push-notifications-label"
    >{$t('Push notifications')}</Field.Title
  >
  {#if support === 'supported' && !loading}
    <div class="flex flex-wrap items-center gap-2 sm:col-start-2 sm:row-span-2 sm:row-start-1">
      {#if deviceSubscribed}
        <Button
          variant="outline"
          size="sm"
          disabled={busy || testing}
          onclick={() => void testNotification()}
        >
          {#if testing}
            <Spinner data-icon="inline-start" />
          {:else}
            <Send data-icon="inline-start" aria-hidden="true" />
          {/if}
          {$t('Send test')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || testing}
          onclick={() => void disableNotifications()}
        >
          {#if busy}
            <Spinner data-icon="inline-start" />
          {:else}
            <BellOff data-icon="inline-start" aria-hidden="true" />
          {/if}
          {$t('Disable')}
        </Button>
      {:else}
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onclick={() => void enableNotifications()}
        >
          {#if busy}
            <Spinner data-icon="inline-start" />
          {:else}
            <Bell data-icon="inline-start" aria-hidden="true" />
          {/if}
          {$t('Enable on this device')}
        </Button>
      {/if}
    </div>
  {/if}
  <Field.Description id="push-notifications-description">
    {#if support === 'ios-install-required'}
      {$t(
        'Add Locus Desk to your Home Screen and open it from there to enable push notifications on iOS.',
      )}
    {:else if support === 'unsupported'}
      {$t('Push notifications are not supported in this browser.')}
    {:else if loading}
      {$t('Loading notification settings…')}
    {:else if permission === 'denied'}
      {$t('Notifications are blocked. Enable them in browser or iOS Settings.')}
    {:else if deviceSubscribed}
      {$t('Enabled on this device ({count} active). Receive automatic article summaries.', {
        count: Math.max(subscriptionCount, 1),
      })}
    {:else}
      {$t('Receive automatic article summaries on this device when auto-summarize is enabled.')}
    {/if}
  </Field.Description>
</Field.Field>

{#if error}<StatusMessage tone="error">{error}</StatusMessage>{/if}
{#if notice}<StatusMessage tone="success">{$t(notice)}</StatusMessage>{/if}
