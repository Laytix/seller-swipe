import type { Telegram } from '@twa-dev/types';

declare global {
  interface Window {
    Telegram?: Telegram;
  }
}

declare module 'react' {
  // Folder picker attribute (Chrome, Edge, Safari, Firefox all support it).
  interface InputHTMLAttributes<T> {
    webkitdirectory?: string;
  }
}

export {};
