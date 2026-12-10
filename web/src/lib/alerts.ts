// Browser notification helpers for order updates (customer and driver).
// Notifications are shown through the service worker when it is registered, which also works
// when the app is in the background. Falls back to the page Notification API otherwise.

export type AlertState = 'unsupported' | 'default' | 'granted' | 'denied';

export function getAlertState(): AlertState {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission as AlertState;
}

// Must be called from a user gesture (button click) on iOS and most Android browsers.
export async function requestAlertPermission(): Promise<AlertState> {
  if (getAlertState() === 'unsupported') return 'unsupported';
  const result = await Notification.requestPermission();
  return result as AlertState;
}

export async function showOrderAlert(title: string, body: string, url = '/'): Promise<void> {
  if (getAlertState() !== 'granted') return;
  const options: NotificationOptions & { renotify?: boolean } = {
    body,
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: `quickzy-${url}`,
    renotify: true,
    data: { url },
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(title, options);
      return;
    }
  } catch {
    // Fall through to the page API
  }
  try {
    new Notification(title, options);
  } catch {
    // Some mobile browsers only allow service worker notifications; nothing else to do
  }
}
