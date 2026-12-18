// Thin wrapper over Telegram's official Mini App script (telegram-web-app.js).
// Outside Telegram the script still loads, but initData is empty, so IN_TG is false.
import type { WebApp } from '@twa-dev/types';

export const tg: WebApp | undefined = window.Telegram?.WebApp;
export const IN_TG = !!(tg && tg.initData);

export function tgAtLeast(version: string): boolean {
  return IN_TG && !!tg && typeof tg.isVersionAtLeast === 'function' && tg.isVersionAtLeast(version);
}

export const CLOUD = tgAtLeast('6.9') && tg?.CloudStorage ? tg.CloudStorage : null;

export function initTelegram() {
  if (!IN_TG || !tg) return;
  tg.ready();
  tg.expand();
  if (tgAtLeast('7.7')) tg.disableVerticalSwipes(); // so swiping cards doesn't close the app
}

export function isDark(): boolean {
  if (IN_TG && tg) return tg.colorScheme === 'dark';
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function haptic(style: 'light' | 'medium' | 'heavy' = 'light') {
  if (!tgAtLeast('6.1')) return;
  try { tg!.HapticFeedback.impactOccurred(style); } catch { /* ignore */ }
}

/** Browser only: t.me links as tg:// so they open in the Telegram app directly, without a t.me web page. */
export function toAppLink(url: string): string {
  let m = /^https:\/\/t\.me\/c\/(\d+)\/(\d+)$/.exec(url);
  if (m) return `tg://privatepost?channel=${m[1]}&post=${m[2]}`;
  m = /^https:\/\/t\.me\/([A-Za-z0-9_]{4,32})\/(\d+)$/.exec(url);
  if (m) return `tg://resolve?domain=${m[1]}&post=${m[2]}`;
  m = /^https:\/\/t\.me\/([A-Za-z0-9_]{4,32})$/.exec(url);
  if (m) return `tg://resolve?domain=${m[1]}&profile`; // documented: opens the profile rather than the chat
  return url;
}

export function openLink(url: string | null | undefined) {
  if (!url || !/^(https:|tg:|tel:)/.test(url)) return;
  if (IN_TG && tg) {
    // Since Bot API 7.0 the Mini App stays open after openTelegramLink.
    if (url.startsWith('https://t.me/')) tg.openTelegramLink(url);
    else if (url.startsWith('https:')) tg.openLink(url);
    return;
  }
  const app = toAppLink(url);
  if (app.startsWith('tg:') || app.startsWith('tel:')) window.location.href = app;
  else window.open(app, '_blank', 'noopener');
}

export function askConfirm(message: string): Promise<boolean> {
  return new Promise(resolve => {
    if (tgAtLeast('6.2')) tg!.showConfirm(message, ok => resolve(!!ok));
    else resolve(window.confirm(message));
  });
}
