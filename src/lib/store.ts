// A tiny external store: state is mutated in place by `update`, which bumps a version
// so React re-renders, and saves to localStorage shortly after.
import { useSyncExternalStore } from 'react';
import { emptyState, type State } from './types';

// Same key as the first (plain JS) version, so existing data carries over.
const STORE_KEY = 'sellerSwipe.v1';

function load(): State {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (s && s.v === 1) {
      const base = emptyState();
      return { ...base, ...s, prefs: { ...base.prefs, ...(s.prefs || {}) } };
    }
  } catch { /* fall through */ }
  return emptyState();
}

let state: State = load();
let version = 0;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let onSaveError: (() => void) | null = null;

export const getState = () => state;

function notify() {
  version++;
  listeners.forEach(l => l());
}

export function saveNow() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch { onSaveError?.(); }
}

export function update(mutate: (s: State) => void, opts: { immediate?: boolean } = {}) {
  mutate(state);
  clearTimeout(saveTimer);
  if (opts.immediate) saveNow();
  else saveTimer = setTimeout(saveNow, 150);
  notify();
}

/** Re-render without changing saved data (e.g. photos loaded into memory). */
export const touch = notify;

export function resetState() {
  state = emptyState();
  clearTimeout(saveTimer);
  localStorage.removeItem(STORE_KEY);
  notify();
}

export function setSaveErrorHandler(fn: () => void) { onSaveError = fn; }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Returns the live state; the component re-renders whenever it changes. */
export function useAppState(): State {
  useSyncExternalStore(subscribe, () => version);
  return state;
}

window.addEventListener('pagehide', saveNow);
