// Notifications on this device also with the page closed: the browser's push
// subscription, which the server keeps (cli/web/push.ts). Web GUI only.

import i18n from './i18n/index.js';

/** `install`: an iPhone or iPad has them only for an app on its Home Screen. */
export type PushSupport = 'yes' | 'install' | 'no';

export function pushSupport(): PushSupport {
  // Electron has the class and no push service behind it.
  if (!window.isSecureContext || !('serviceWorker' in navigator) || navigator.userAgent.includes('Electron/')) return 'no';
  if ('PushManager' in window) return 'yes';
  const apple = /iPhone|iPad/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
  return apple ? 'install' : 'no';
}

let on = false;
/** Whether the server tells this device: then the page does not, or it would be told twice. */
export const pushOn = (): boolean => on;

async function call(path: string, body?: object): Promise<any> {
  const res = await fetch(`/api/push${path}`, {
    ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const answer = await res.json();
  if (answer.ok === false) throw new Error(answer.error);
  return answer;
}

const subscription = async (): Promise<PushSubscription | null> =>
  (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;

const base64url = (key: ArrayBuffer | null | undefined): string =>
  btoa(String.fromCharCode(...new Uint8Array(key ?? new ArrayBuffer(0))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** Subscribe, or tell the server again what it may have lost. */
async function register(): Promise<void> {
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  const { publicKey } = await call('');
  let sub = await pushManager.getSubscription();
  // Made for a caretaker with other keys: nothing sent with the new ones would arrive.
  if (sub && base64url(sub.options.applicationServerKey) !== publicKey) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  await call('/subscribe', { ...sub.toJSON(), language: i18n.language });
  on = true;
}

/** Only after a click, with the permission given. */
export const enablePush = register;

export async function disablePush(): Promise<void> {
  on = false;
  const sub = await subscription();
  if (!sub) return;
  await sub.unsubscribe();
  await call('/unsubscribe', { endpoint: sub.endpoint });
}

export async function testPush(): Promise<void> {
  await call('/test', { endpoint: (await subscription())?.endpoint });
}

/** When the page opens: whether this device is subscribed. */
export const pushReady: Promise<boolean> = (async () => {
  if (typeof window === 'undefined' || document.documentElement.dataset.surface !== 'web' || pushSupport() !== 'yes') return false;
  try {
    if (Notification.permission !== 'granted' || !(await subscription())) return false;
    await register();
  } catch (err) {
    console.warn('[push] subscription not renewed:', err);
  }
  return on;
})();

/** Those shown by the server for what no longer wants the user. */
export async function closePushed(wanted: (id: string) => boolean): Promise<void> {
  if (!on) return;
  const registration = await navigator.serviceWorker.getRegistration();
  for (const notice of (await registration?.getNotifications()) ?? []) {
    const id = notice.data?.id;
    if (id && id !== 'test' && !wanted(id)) notice.close();
  }
}
