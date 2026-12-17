// Syncs choices + notes through Telegram CloudStorage (Mini App only).
// One key per seller: "c_<sellerId>" -> {id, v, ca, n, na, nm, l}. Limits: 1024 keys, 4096 chars a value.
import { latestPostLink, sellerHandle } from './links';
import { getState, update } from './store';
import { CLOUD } from './telegram';
import { isChoice, type State } from './types';
import { isUsername, num, safeLink, str } from './util';

export const cloudEnabled = !!CLOUD;

const cloudKey = (id: string) => 'c_' + id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
const dirty = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
let onError: (() => void) | null = null;
let warned = false;

export function setCloudErrorHandler(fn: () => void) { onError = fn; }

function cloudValue(id: string): string | null {
  const state = getState();
  const c = state.choices[id], n = state.notes[id], s = state.sellers[id];
  if (!c && !(n && n.t)) return null;
  const rec = {
    id, v: c ? c.v : '', ca: c ? c.at : 0,
    n: n ? n.t : '', na: n ? n.at : 0,
    nm: s ? s.name.slice(0, 100) : '',
    l: s ? latestPostLink(state, s) || '' : '',
    h: s ? sellerHandle(state, s) || '' : '',
  };
  let out = JSON.stringify(rec);
  while (out.length > 4000 && rec.n) {
    rec.n = rec.n.slice(0, Math.floor(rec.n.length * 0.8));
    out = JSON.stringify(rec);
  }
  return out;
}

function flush() {
  if (!CLOUD) return;
  for (const id of dirty) {
    const val = cloudValue(id);
    if (val == null) CLOUD.removeItem(cloudKey(id));
    else CLOUD.setItem(cloudKey(id), val, err => {
      if (err && !warned) { warned = true; onError?.(); }
    });
  }
  dirty.clear();
}

export function cloudPush(id: string) {
  if (!CLOUD) return;
  dirty.add(id);
  clearTimeout(timer);
  timer = setTimeout(flush, 800);
}

export function cloudPushAll() {
  const s = getState();
  new Set([...Object.keys(s.choices), ...Object.keys(s.notes)]).forEach(cloudPush);
}

export interface RemoteRecord { id?: unknown; v?: unknown; ca?: unknown; n?: unknown; na?: unknown; nm?: unknown; l?: unknown; h?: unknown }

/**
 * Merge a choice/note record from another device or a backup. Newest wins.
 * Returns true when this device's copy is newer (so it should be pushed back).
 */
export function mergeRemote(state: State, r: RemoteRecord): boolean {
  if (!r || typeof r.id !== 'string' || !r.id) return false;
  const id = r.id.slice(0, 200);
  const ca = num(r.ca), na = num(r.na), link = safeLink(r.l);
  let localNewer = false;
  const c = state.choices[id];
  if (isChoice(r.v) && (!c || c.at < ca)) state.choices[id] = { v: r.v, at: ca };
  else if (c && c.at > ca) localNewer = true;
  const n = state.notes[id];
  if (na && (!n || n.at < na)) state.notes[id] = { t: str(r.n), at: na };
  else if (n && n.at > na) localNewer = true;
  const handle = typeof r.h === 'string' && isUsername(r.h) ? r.h : undefined;
  const s = state.sellers[id];
  if (!s) {
    state.sellers[id] = { id, name: str(r.nm, 200) || 'Unknown seller', groups: {}, posts: [], total: 0, first: 0, last: 0, contacts: [], cloudLink: link, handle };
  } else {
    if (link && !s.cloudLink) s.cloudLink = link;
    if (handle && !s.handle) s.handle = handle;
  }
  return localNewer;
}

/** On start: pull what other devices saved, then push anything only this device has. */
export function cloudPull(onDone: () => void) {
  if (!CLOUD) return;
  const cloud = CLOUD;
  cloud.getKeys((err, keys) => {
    if (err || !Array.isArray(keys)) return;
    const ours = keys.filter(k => k.startsWith('c_'));
    const remoteIds = new Set<string>();
    const toPush = new Set<string>();
    const chunks: string[][] = [];
    for (let i = 0; i < ours.length; i += 100) chunks.push(ours.slice(i, i + 100));
    const finish = () => {
      update(state => {
        new Set([...Object.keys(state.choices), ...Object.keys(state.notes)]).forEach(id => {
          if (!remoteIds.has(id)) toPush.add(id);
        });
      });
      toPush.forEach(cloudPush);
      onDone();
    };
    if (!chunks.length) return finish();
    let pending = chunks.length;
    chunks.forEach(chunk => cloud.getItems(chunk, (e, values) => {
      if (!e && values) {
        update(state => {
          for (const raw of Object.values(values)) {
            try {
              const r = JSON.parse(raw) as RemoteRecord;
              if (!r || typeof r.id !== 'string') continue;
              remoteIds.add(r.id);
              if (mergeRemote(state, r)) toPush.add(r.id);
            } catch { /* skip bad value */ }
          }
        });
      }
      if (--pending === 0) finish();
    }));
  });
}

export function cloudEraseAll() {
  if (!CLOUD) return;
  const cloud = CLOUD;
  cloud.getKeys((err, keys) => {
    if (err || !Array.isArray(keys)) return;
    const ours = keys.filter(k => k.startsWith('c_'));
    if (ours.length) cloud.removeItems(ours);
  });
}
