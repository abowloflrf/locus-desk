import { mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import { getPushStatus, sendTestPush, subscribePush, unsubscribePush } from '../api/push';
import PushNotificationSettings from './PushNotificationSettings.svelte';

vi.mock('../api/push', () => ({
  getPushStatus: vi.fn(),
  subscribePush: vi.fn(),
  unsubscribePush: vi.fn(),
  sendTestPush: vi.fn(),
}));

const originalServiceWorker = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
const originalPushManager = Object.getOwnPropertyDescriptor(window, 'PushManager');
const originalNotification = Object.getOwnPropertyDescriptor(window, 'Notification');
const originalUserAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');

function restoreGlobals() {
  if (originalServiceWorker)
    Object.defineProperty(navigator, 'serviceWorker', originalServiceWorker);
  else Reflect.deleteProperty(navigator, 'serviceWorker');
  if (originalPushManager) Object.defineProperty(window, 'PushManager', originalPushManager);
  else Reflect.deleteProperty(window, 'PushManager');
  if (originalNotification) Object.defineProperty(window, 'Notification', originalNotification);
  else Reflect.deleteProperty(window, 'Notification');
  if (originalUserAgent) Object.defineProperty(navigator, 'userAgent', originalUserAgent);
  else Reflect.deleteProperty(navigator, 'userAgent');
}

afterEach(() => {
  vi.resetAllMocks();
  restoreGlobals();
  document.body.replaceChildren();
});

it('guides iOS browser users to install the PWA to Home Screen first', async () => {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
  });
  const component = mount(PushNotificationSettings, { target: document.body });
  try {
    await tick();
    expect(document.body.textContent).toContain('Add Locus Desk to your Home Screen');
    expect(getPushStatus).not.toHaveBeenCalled();
  } finally {
    await unmount(component);
  }
});

it('subscribes, sends a test notification, and unsubscribes on supported browsers', async () => {
  let activeSub: {
    endpoint: string;
    toJSON: () => { keys: { p256dh: string; auth: string } };
    unsubscribe: () => Promise<boolean>;
  } | null = null;

  const unsubscribeMock = vi.fn().mockImplementation(async () => {
    activeSub = null;
    return true;
  });
  const subscribeMock = vi.fn().mockImplementation(async () => {
    activeSub = {
      endpoint: 'https://web.push.apple.com/test-sub',
      toJSON: () => ({ keys: { p256dh: 'p256dh_key', auth: 'auth_key' } }),
      unsubscribe: unsubscribeMock,
    };
    return activeSub;
  });
  const registration = {
    pushManager: {
      getSubscription: vi.fn().mockImplementation(async () => activeSub),
      subscribe: subscribeMock,
    },
  };

  Object.defineProperty(window, 'PushManager', {
    configurable: true,
    value: function PushManager() {},
  });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: {
      permission: 'default',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    },
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: vi.fn().mockResolvedValue(registration),
      register: vi.fn().mockResolvedValue(registration),
      ready: Promise.resolve(registration),
    },
  });

  vi.mocked(getPushStatus).mockResolvedValue({
    vapidPublicKey:
      'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    subscriptionCount: 0,
  });
  vi.mocked(subscribePush).mockResolvedValue({ subscriptionCount: 1 });
  vi.mocked(sendTestPush).mockResolvedValue({ sent: 1, failed: 0, removed: 0 });
  vi.mocked(unsubscribePush).mockResolvedValue({ subscriptionCount: 0 });

  const component = mount(PushNotificationSettings, { target: document.body });
  try {
    await vi.waitFor(() => expect(document.body.textContent).toContain('Enable on this device'));

    const findButton = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].find(
        (button) => button.textContent?.trim() === label,
      )!;

    findButton('Enable on this device').click();
    await vi.waitFor(() =>
      expect(subscribePush).toHaveBeenCalledWith(
        {
          endpoint: 'https://web.push.apple.com/test-sub',
          p256dh: 'p256dh_key',
          auth: 'auth_key',
        },
        expect.any(AbortSignal),
      ),
    );
    await vi.waitFor(() => expect(document.body.textContent).toContain('Send test'));

    findButton('Send test').click();
    await vi.waitFor(() => expect(document.body.textContent).toContain('Test notification sent.'));

    findButton('Disable').click();
    await vi.waitFor(() =>
      expect(unsubscribePush).toHaveBeenCalledWith(
        'https://web.push.apple.com/test-sub',
        expect.any(AbortSignal),
      ),
    );
    expect(unsubscribeMock).toHaveBeenCalled();
  } finally {
    await unmount(component);
  }
});

it('re-subscribes when an existing browser subscription uses a different VAPID key', async () => {
  const staleUnsubscribe = vi.fn().mockResolvedValue(true);
  const staleSub = {
    endpoint: 'https://web.push.apple.com/stale-sub',
    options: { applicationServerKey: new Uint8Array([1, 2, 3, 4]).buffer },
    toJSON: () => ({ keys: { p256dh: 'old_p256dh', auth: 'old_auth' } }),
    unsubscribe: staleUnsubscribe,
  };
  const freshSub = {
    endpoint: 'https://web.push.apple.com/fresh-sub',
    toJSON: () => ({ keys: { p256dh: 'new_p256dh', auth: 'new_auth' } }),
    unsubscribe: vi.fn().mockResolvedValue(true),
  };
  let activeSub: typeof staleSub | typeof freshSub | null = staleSub;
  const subscribeMock = vi.fn().mockImplementation(async () => {
    activeSub = freshSub;
    return freshSub;
  });
  const registration = {
    pushManager: {
      getSubscription: vi.fn().mockImplementation(async () => activeSub),
      subscribe: subscribeMock,
    },
  };

  Object.defineProperty(window, 'PushManager', {
    configurable: true,
    value: function PushManager() {},
  });
  Object.defineProperty(window, 'Notification', {
    configurable: true,
    value: {
      permission: 'granted',
      requestPermission: vi.fn().mockResolvedValue('granted'),
    },
  });
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: vi.fn().mockResolvedValue(registration),
      register: vi.fn().mockResolvedValue(registration),
      ready: Promise.resolve(registration),
    },
  });

  vi.mocked(getPushStatus).mockResolvedValue({
    vapidPublicKey:
      'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U',
    subscriptionCount: 1,
  });
  vi.mocked(subscribePush).mockResolvedValue({ subscriptionCount: 1 });

  const component = mount(PushNotificationSettings, { target: document.body });
  try {
    await vi.waitFor(() => expect(document.body.textContent).toContain('Enable on this device'));

    const enableButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Enable on this device',
    )!;
    enableButton.click();

    await vi.waitFor(() => expect(staleUnsubscribe).toHaveBeenCalled());
    await vi.waitFor(() => expect(subscribeMock).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(subscribePush).toHaveBeenCalledWith(
        {
          endpoint: 'https://web.push.apple.com/fresh-sub',
          p256dh: 'new_p256dh',
          auth: 'new_auth',
        },
        expect.any(AbortSignal),
      ),
    );
  } finally {
    await unmount(component);
  }
});
