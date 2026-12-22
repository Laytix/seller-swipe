// A tiny external store: state is mutated in place by `update`, which bumps a version so React
// re-renders, and saves shortly after. Saved in IndexedDB as two records, so a swipe only rewrites
// the small "core" record (choices, notes, groups) and not every seller's posts.
import { useSyncExternalStore } from 'react';
import { forgetSkipped } from './forget';
import { idbClear, idbGet, idbSet } from './idb';
import { claimTab, isActiveTab } from './tabLock';
import { emptyState, type State } from './types';

// Where the first versions kept everything. Read once, moved to IndexedDB, then removed.
const LEGACY_KEY = 'sellerSwipe.v1';

let state: State = emptyState();
let version = 0;
let queueVersion = 0; // changes when anything that affects the swipe order may have changed
let useLocalStorage = false; // fallback when IndexedDB isn't available
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let sellersDirty = false;
// Seller changes that can wait (deleting a skipped seller's posts): written after a quiet spell, so
// swiping doesn't rewrite tens of thousands of sellers on every Skip. If the app closes first, the
// startup pass deletes those posts again.
let sellersLazy = false;
let lazyTimer: ReturnType<typeof setTimeout> | undefined;
const LAZY_MS = 5000;
let loaded = false; // nothing is saved before saved data is read, or an empty state would replace it
let onSaveError: (() => void) | null = null;

export const getState = () => state;
export const getQueueVersion = () => queueVersion;

function normalize(raw: Partial<State> | null | undefined): State {
  const base = emptyState();
  if (!raw || raw.v !== 1) return base;
  return {
    ...base, ...raw,
    prefs: { ...base.prefs, ...(raw.prefs || {}) },
    undone: raw.undone || {},
    tags: raw.tags || {},
    removed: raw.removed || {},
    sync: raw.sync || {},
  };
}

/** Load saved data. Call once before rendering. `onLost`: the app was opened in another tab and this one stopped. */
export async function initStore(onLost: () => void = () => {}) {
  await claimTab(flushAll, onLost);
  try {
    const core = await idbGet<Partial<State>>('core');
    if (core) {
      const sellers = await idbGet<State['sellers']>('sellers');
      state = normalize({ ...core, sellers: sellers || {} });
    } else {
      const legacy = localStorage.getItem(LEGACY_KEY);
      if (legacy) {
        state = normalize(JSON.parse(legacy));
        await writeIdb(true);
        localStorage.removeItem(LEGACY_KEY);
      }
    }
  } catch {
    useLocalStorage = true;
    try { state = normalize(JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null')); } catch { state = emptyState(); }
  }
  loaded = true;
  // Skipped sellers' posts are deleted; catches older data and Skips made just before the app closed.
  if (forgetSkipped(state)) { sellersLazy = true; lazyTimer = setTimeout(flushLazy, LAZY_MS); }
  queueVersion++;
  notify();
}

function flushLazy() {
  lazyTimer = undefined;
  if (!sellersLazy) return;
  sellersLazy = false;
  sellersDirty = true;
  saveNow();
}

function coreOf(s: State) {
  const { sellers: _sellers, ...core } = s;
  return core;
}

function writeIdb(withSellers: boolean) {
  const jobs = [idbSet('core', coreOf(state))];
  if (withSellers) jobs.push(idbSet('sellers', state.sellers));
  return Promise.all(jobs);
}

function notify() {
  version++;
  listeners.forEach(l => l());
}

export async function saveNow(): Promise<void> {
  clearTimeout(saveTimer);
  if (!loaded || !isActiveTab()) return;
  const withSellers = sellersDirty;
  sellersDirty = false;
  if (withSellers) sellersLazy = false;
  else if (sellersLazy && !lazyTimer) lazyTimer = setTimeout(flushLazy, LAZY_MS);
  if (useLocalStorage) {
    try { localStorage.setItem(LEGACY_KEY, JSON.stringify(state)); } catch { onSaveError?.(); }
    return;
  }
  await writeIdb(withSellers).catch(() => { sellersDirty ||= withSellers; onSaveError?.(); });
}

/**
 * Change the state. Pass `{ sellers: false }` when only choices, notes, prefs or sync info change,
 * so the (large) seller records aren't rewritten, and `{ sellers: 'lazy' }` when seller changes can wait.
 */
export function update(mutate: (s: State) => void, opts: { immediate?: boolean; sellers?: boolean | 'lazy'; queue?: boolean } = {}) {
  mutate(state);
  if (opts.queue !== false) queueVersion++;
  if (opts.sellers === 'lazy') { sellersLazy = true; clearTimeout(lazyTimer); lazyTimer = undefined; }
  else if (opts.sellers !== false) sellersDirty = true;
  clearTimeout(saveTimer);
  if (opts.immediate) saveNow();
  else saveTimer = setTimeout(saveNow, 300);
  notify();
}

/** Re-render without changing saved data (e.g. photos loaded into memory, sync progress). */
export const touch = notify;

export function resetState() {
  state = emptyState();
  queueVersion++;
  clearTimeout(saveTimer);
  clearTimeout(lazyTimer);
  lazyTimer = undefined;
  sellersDirty = false;
  sellersLazy = false;
  localStorage.removeItem(LEGACY_KEY);
  idbClear().catch(() => { /* nothing to clear */ });
  notify();
}

export function setSaveErrorHandler(fn: () => void) { onSaveError = fn; }

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Returns the live state; the component re-renders whenever it changes. */
export function useAppState(): State {
  useSyncExternalStore(subscribe, () => version);
  return state;
}

// Leaving the page (or the Mini App going to the background): write everything now.
function flushAll() {
  if (sellersLazy) { sellersLazy = false; sellersDirty = true; }
  return saveNow();
}
window.addEventListener('pagehide', () => { void flushAll(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flushAll(); });
