// A tiny external store: state is mutated in place by `update`, which bumps a version so React
// re-renders, and saves shortly after. Saved in IndexedDB as two records, so a swipe only rewrites
// the small "core" record (choices, notes, groups) and not every seller's posts.
import { useSyncExternalStore } from 'react';
import { idbClear, idbGet, idbSet } from './idb';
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
    sync: raw.sync || {},
  };
}

/** Load saved data. Call once before rendering. */
export async function initStore() {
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
  queueVersion++;
  notify();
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

export function saveNow() {
  clearTimeout(saveTimer);
  const withSellers = sellersDirty;
  sellersDirty = false;
  if (useLocalStorage) {
    try { localStorage.setItem(LEGACY_KEY, JSON.stringify(state)); } catch { onSaveError?.(); }
    return;
  }
  writeIdb(withSellers).catch(() => { sellersDirty ||= withSellers; onSaveError?.(); });
}

/**
 * Change the state. Pass `{ sellers: false }` when only choices, notes, prefs or sync info change,
 * so the (large) seller records aren't rewritten.
 */
export function update(mutate: (s: State) => void, opts: { immediate?: boolean; sellers?: boolean; queue?: boolean } = {}) {
  mutate(state);
  if (opts.queue !== false) queueVersion++;
  if (opts.sellers !== false) sellersDirty = true;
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
  sellersDirty = false;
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

window.addEventListener('pagehide', saveNow);
