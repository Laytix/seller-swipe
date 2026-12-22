// Telegram sync (Mini App only), through CloudStorage: 1024 keys of up to 4096 characters per user.
// Layout:
//   d00–dff   choices, in 256 shared slots: { shortId: "<K|M|S|X><seconds since 2023-11-14, base 36>" }  (X = undone)
//             (first versions wrote "<k|m|s|x><milliseconds, base 36>" under u<digits> ids: still read, rewritten on sync)
//   n00–n1f   notes, in 32 shared slots:   { shortId: [text, time in base 36] }
//   t00–t1f   tags, in 32 shared slots:    { shortId: ["tag,tag", time in base 36] }
//   a00–a07   sellers you added by hand:   { shortId: [time, name, username, link, where, group id] } or [time] once removed
//   pm        manifest of the seller list:  { id, n pieces, len, sum, counts }
//   p0–p689   the seller list: gzip + base64 JSON, split into 4000-character pieces
//   c_<id>    the first version's one-key-per-seller format: merged once, then deleted
// The computer that loads exports sends the seller list (with the newest posts of sellers still to
// decide, trimmed to fit); phones receive it. Choices and notes sync both ways, newest wins.
import { ADDED_ID, matchAdded, putAdded, removeAddedFrom } from './added';
import { isDeleted, leftContacts } from './deleted';
import { forgetSkipped, isSkipped, skipLifted, skipsLifted } from './forget';
import { mergeRanges, TEXT_LIMIT } from './importer';
import { latestPostLink } from './links';
import { canCompress, gunzipB64, gzipB64, hash32 } from './pack';
import { getState, saveNow, touch, update } from './store';
import { isActiveTab } from './tabLock';
import { CLOUD } from './telegram';
import { cleanTag, isChoice, MAX_TAGS, type ChoiceValue, type Group, type Post, type Seller, type State } from './types';
import { isUsername, num, obj, safeLink, str } from './util';

export const cloudEnabled = !!CLOUD;
export const pileSupported = cloudEnabled && canCompress;

const CHOICE_SLOTS = 256;
const NOTE_SLOTS = 32;
const TAG_SLOTS = 32;
const ADDED_SLOTS = 8;
const VALUE_MAX = 4096;
const PIECE = 4000;
const MAX_PIECES = 690;            // 1024 keys − 328 slots − manifest − spare
const MAX_KEYS = 1024;
// Dev builds only: localStorage 'test.capacity' shrinks the space, to test trimming. Removed from production builds.
const CAPACITY = (import.meta.env.DEV && Number(localStorage.getItem('test.capacity'))) || PIECE * MAX_PIECES;
const NOTE_SYNC_MAX = 500;
const BATCH = 50;                  // keys per getItems/removeItems call

// ---------- status, for the UI ----------

export interface SyncStatus {
  phase: 'idle' | 'checking' | 'preparing' | 'sending' | 'receiving' | 'error';
  done?: number;
  total?: number;
  message?: string;
}
let status: SyncStatus = { phase: 'idle' };
export const getSyncStatus = () => status;
function setStatus(s: SyncStatus) { status = s; touch(); }

let onError: ((msg: string) => void) | null = null;
export function setCloudErrorHandler(fn: (msg: string) => void) { onError = fn; }

// ---------- CloudStorage as promises ----------

function call<T>(fn: (cb: (err: string | null, res?: T) => unknown) => void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    try { fn((err, res) => (err ? reject(new Error(String(err))) : resolve(res))); } catch (e) { reject(e); }
  });
}
const cloud = () => { if (!CLOUD) throw new Error('Telegram sync is not available here'); return CLOUD; };
const getKeys = async () => (await call<string[]>(cb => cloud().getKeys(cb))) || [];
const setItem = (k: string, v: string) => call<boolean>(cb => cloud().setItem(k, v, cb));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function retry<T>(fn: () => Promise<T>, tries = 4): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) { if (i >= tries - 1) throw e; await sleep(600 * 2 ** i); }
  }
}

async function getMany(keys: string[], progress?: (n: number) => void): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let i = 0; i < keys.length; i += BATCH) {
    const part = keys.slice(i, i + BATCH);
    Object.assign(out, (await retry(() => call<Record<string, string>>(cb => cloud().getItems(part, cb)))) || {});
    progress?.(Math.min(keys.length, i + BATCH));
  }
  return out;
}

async function removeMany(keys: string[]) {
  for (let i = 0; i < keys.length; i += BATCH) {
    const part = keys.slice(i, i + BATCH);
    await retry(() => call<boolean>(cb => cloud().removeItems(part, cb)));
  }
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => { while (next < items.length) await fn(items[next++]); };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

// ---------- choice and note slots ----------

// User ids are written in base 36 ("v" + 7 characters instead of "u" + 10 digits): with 50k+ sellers
// decided, the choice slots would otherwise fill up.
const shortId = (id: string) =>
  /^user\d{1,15}$/.test(id) ? 'v' + Number(id.slice(4)).toString(36)
    : /^channel\d+$/.test(id) ? 'c' + id.slice(7) : '!' + id;
function longId(s: string): string | null {
  const rest = s.slice(1);
  if (s[0] === 'v' && /^[0-9a-z]{1,10}$/.test(rest)) return 'user' + parseInt(rest, 36);
  if (s[0] === 'u' && /^\d+$/.test(rest)) return 'user' + rest;
  if (s[0] === 'c' && /^\d+$/.test(rest)) return 'channel' + rest;
  if (s[0] === '!' && rest && rest.length <= 200) return rest;
  return null;
}

const SLOT_COUNT = { d: CHOICE_SLOTS, n: NOTE_SLOTS, t: TAG_SLOTS, a: ADDED_SLOTS } as const;
const slotOf = (prefix: keyof typeof SLOT_COUNT, id: string) =>
  prefix + (hash32(id) % SLOT_COUNT[prefix]).toString(16).padStart(2, '0');
const ALL_SLOTS = [
  ...Array.from({ length: CHOICE_SLOTS }, (_, i) => 'd' + i.toString(16).padStart(2, '0')),
  ...Array.from({ length: NOTE_SLOTS }, (_, i) => 'n' + i.toString(16).padStart(2, '0')),
  ...Array.from({ length: TAG_SLOTS }, (_, i) => 't' + i.toString(16).padStart(2, '0')),
  ...Array.from({ length: ADDED_SLOTS }, (_, i) => 'a' + i.toString(16).padStart(2, '0')),
];
const isSlotKey = (k: string) => /^[dnta][0-9a-f]{2}$/.test(k);

const CODE: Record<ChoiceValue, string> = { keep: 'K', maybe: 'M', skip: 'S' };
const FROM_CODE: Record<string, ChoiceValue> = { k: 'keep', m: 'maybe', s: 'skip', K: 'keep', M: 'maybe', S: 'skip' };
// Choice times are written in whole seconds after this moment (upper-case codes); lower-case codes are milliseconds.
const EPOCH_S = 1_700_000_000;
const choiceTime = (ms: number) => Math.max(0, Math.floor(ms / 1000) - EPOCH_S).toString(36);
function readChoiceTime(val: string): number {
  const n = parseInt(val.slice(1), 36);
  if (!(n >= 0)) return 0;
  return val[0] === val[0].toUpperCase() ? (n + EPOCH_S) * 1000 : n;
}

type Slot = Record<string, unknown>;

/** What this device would write into a slot. */
function buildSlot(state: State, key: string): Slot {
  const out: Slot = {};
  if (key[0] === 'd') {
    const ids = new Set([...Object.keys(state.choices), ...Object.keys(state.undone)]);
    ids.forEach(id => {
      if (slotOf('d', id) !== key) return;
      const c = state.choices[id], u = state.undone[id] || 0;
      if (c && c.at >= u) out[shortId(id)] = CODE[c.v] + choiceTime(c.at);
      else if (u) out[shortId(id)] = 'X' + choiceTime(u);
    });
  } else if (key[0] === 'n') {
    for (const [id, n] of Object.entries(state.notes)) {
      if (slotOf('n', id) === key) out[shortId(id)] = [n.t.slice(0, NOTE_SYNC_MAX), n.at.toString(36)];
    }
  } else if (key[0] === 't') {
    for (const [id, ts] of Object.entries(state.tags)) {
      if (slotOf('t', id) === key) out[shortId(id)] = [ts.t.join(','), ts.at.toString(36)];
    }
  } else {
    for (const s of Object.values(state.sellers)) {
      if (!s.added || slotOf('a', s.id) !== key) continue;
      const gid = Object.keys(s.groups)[0] || '';
      out[shortId(s.id)] = [s.added.toString(36), s.name, s.handle || '', s.cloudLink || '', s.where || '', gid];
    }
    for (const [id, at] of Object.entries(state.removed)) {
      if (slotOf('a', id) === key && !state.sellers[id]) out[shortId(id)] = [at.toString(36)];
    }
  }
  return out;
}

/** Merge a slot from Telegram into the state. Newest wins, entry by entry. */
function mergeSlot(state: State, key: string, slot: Slot) {
  for (const [sid, val] of Object.entries(slot)) {
    const id = longId(sid);
    if (!id) continue;
    if (key[0] === 'd') {
      if (typeof val !== 'string' || !val) continue;
      const at = readChoiceTime(val);
      if (!(at > 0)) continue;
      const c = state.choices[id], u = state.undone[id] || 0;
      // Times are compared in whole seconds: the same choice read back must not count as newer.
      if (Math.floor(at / 1000) <= Math.floor(Math.max(c?.at || 0, u) / 1000)) continue;
      if (FROM_CODE[val[0]] !== 'skip') skipLifted(state, c);
      if (val[0] === 'x' || val[0] === 'X') { delete state.choices[id]; state.undone[id] = at; }
      else if (FROM_CODE[val[0]]) { state.choices[id] = { v: FROM_CODE[val[0]], at }; delete state.undone[id]; }
    } else if (key[0] === 'n') {
      if (!Array.isArray(val)) continue;
      const at = parseInt(str(val[1], 20), 36);
      if (!(at > 0) || (state.notes[id]?.at || 0) >= at) continue;
      state.notes[id] = { t: str(val[0], NOTE_SYNC_MAX), at };
    } else if (key[0] === 'a') {
      if (!Array.isArray(val) || !ADDED_ID.test(id)) continue;
      const at = parseInt(str(val[0], 20), 36);
      const s = state.sellers[id];
      if (!(at > 0) || at <= Math.max(s?.added || 0, state.removed[id] || 0)) continue;
      if (s && !s.added) continue; // never replace a seller from an export
      if (val.length === 1) { removeAddedFrom(state, id, at); state.removed[id] = at; continue; }
      const handle = str(val[2], 40), link = safeLink(val[3]), gid = str(val[5], 40);
      putAdded(state, {
        id, at, name: str(val[1], 200) || (handle ? '@' + handle : 'Added seller'),
        handle: isUsername(handle) ? handle : undefined, link: link || undefined,
        where: str(val[4], 120), gid: /^\d+$/.test(gid) ? gid : undefined,
      });
    } else {
      if (!Array.isArray(val)) continue;
      const at = parseInt(str(val[1], 20), 36);
      if (!(at > 0) || (state.tags[id]?.at || 0) >= at) continue;
      const t = [...new Set(str(val[0], 2000).split(',').map(cleanTag).filter(Boolean))].slice(0, MAX_TAGS).sort();
      state.tags[id] = { t, at };
    }
  }
}

async function packSlot(slot: Slot): Promise<string | null> {
  const json = JSON.stringify(slot);
  if (json.length <= VALUE_MAX) return json;
  if (!canCompress) return null;
  const z = 'z' + await gzipB64(json);
  return z.length <= VALUE_MAX ? z : null;
}

async function unpackSlot(raw: string | undefined): Promise<Slot> {
  if (!raw) return {};
  try { return obj(JSON.parse(raw[0] === 'z' ? await gunzipB64(raw.slice(1)) : raw)); } catch { return {}; }
}

const sameSlot = (a: Slot, b: Slot) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every(k => JSON.stringify(a[k]) === JSON.stringify(b[k]));
};

// One warning per kind each time the app is open, not one per change.
const warnedFull = new Set<string>();
function tooFull(key: string) {
  const kind = key[0];
  if (warnedFull.has(kind)) return;
  warnedFull.add(kind);
  const what = kind === 'd' ? 'choices' : kind === 'n' ? 'notes' : kind === 't' ? 'tags' : 'sellers you added';
  onError?.(`Telegram's space for ${what} is full, so some won't sync. They are still saved on this device.`);
}

const dirty = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> | null = null;
let failures = 0; // flushes failed in a row
const RETRY_MS = [5_000, 15_000, 60_000, 300_000];

/** Read each changed slot, merge, write it back: a choice made meanwhile on another device isn't lost. */
async function flushSlots(): Promise<void> {
  if (flushing) { await flushing; if (!dirty.size) return; }
  flushing = (async () => {
    let keys: string[] = [];
    try {
      while (dirty.size) {
        keys = [...dirty];
        dirty.clear();
        const remote = await getMany(keys);
        const slots: Record<string, Slot> = {};
        for (const k of keys) slots[k] = await unpackSlot(remote[k]);
        update(s => { for (const k of keys) mergeSlot(s, k, slots[k]); forgetSkipped(s); }, { sellers: 'lazy' });
        for (const k of keys) {
          const mine = buildSlot(getState(), k);
          if (sameSlot(mine, slots[k])) continue;
          const val = await packSlot(mine);
          if (val == null) { tooFull(k); continue; }
          await retry(() => setItem(k, val));
        }
      }
      failures = 0;
    } catch {
      // Slots already written are compared again next time and skipped.
      keys.forEach(k => dirty.add(k));
      clearTimeout(flushTimer);
      flushTimer = setTimeout(() => { void flushSlots(); }, RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      if (!failures++) onError?.('Telegram sync is unavailable right now. Your choices are saved on this device and will sync later.');
    }
  })();
  try { await flushing; } finally { flushing = null; }
}

function schedule(key: string) {
  if (!CLOUD) return;
  dirty.add(key);
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => { void flushSlots(); }, 800);
}

// Back online: don't wait for the next retry.
window.addEventListener('online', () => { if (dirty.size) { clearTimeout(flushTimer); void flushSlots(); } });

export const pushChoice = (id: string) => schedule(slotOf('d', id));
export const pushNote = (id: string) => schedule(slotOf('n', id));
export const pushTags = (id: string) => schedule(slotOf('t', id));
export const pushAdded = (id: string) => schedule(slotOf('a', id));

/** After an export merged added sellers into loaded ones: send the removals and the moved choices, notes and tags. */
export function pushMerged(pairs: [string, string][]) {
  for (const [from, to] of pairs) { pushAdded(from); [from, to].forEach(id => { pushChoice(id); pushNote(id); pushTags(id); }); }
}

/** After a restore: send every choice and note. */
export function cloudPushAll() {
  if (!CLOUD) return;
  const s = getState();
  [...Object.keys(s.choices), ...Object.keys(s.undone)].forEach(pushChoice);
  Object.keys(s.notes).forEach(pushNote);
  Object.keys(s.tags).forEach(pushTags);
  Object.values(s.sellers).forEach(x => { if (x.added) pushAdded(x.id); });
  Object.keys(s.removed).forEach(pushAdded);
}

// ---------- backups and the first version's records ----------

export interface RemoteRecord { id?: unknown; v?: unknown; ca?: unknown; n?: unknown; na?: unknown; nm?: unknown; l?: unknown; h?: unknown }

/** Merge one choice/note record (from a backup or the old sync format). Newest wins. */
export function mergeRemote(state: State, r: RemoteRecord) {
  if (!r || typeof r.id !== 'string' || !r.id) return;
  const id = r.id.slice(0, 200);
  const ca = num(r.ca), na = num(r.na);
  const c = state.choices[id];
  if (isChoice(r.v) && ca > Math.max(c?.at || 0, state.undone[id] || 0)) { state.choices[id] = { v: r.v, at: ca }; delete state.undone[id]; }
  const n = state.notes[id];
  if (na && (!n || n.at < na)) state.notes[id] = { t: str(r.n), at: na };
  const link = safeLink(r.l);
  const handle = typeof r.h === 'string' && isUsername(r.h) ? r.h : undefined;
  const s = state.sellers[id];
  if (!s && (r.nm || link)) {
    state.sellers[id] = { id, name: str(r.nm, 200) || 'Unknown seller', groups: {}, posts: [], total: 0, first: 0, last: 0, contacts: [], cloudLink: link, handle };
  } else if (s) {
    if (link && !s.cloudLink) s.cloudLink = link;
    if (handle && !s.handle) s.handle = handle;
  }
}

// ---------- the seller list ----------

interface Manifest { v: 1; id: string; at: number; n: number; len: number; sum: number; sellers: number; withPosts: number; toDecide: number; postsEach: number }

/**
 * Sellers the list carries. Skipped ones are left out to save space: other devices learn they're skipped
 * from the choices, and keep the details of any they already had. Sellers you added by hand sync through
 * their own slots.
 */
const listed = (state: State): Seller[] => Object.values(state.sellers).filter(s => !s.added && !isSkipped(state, s.id));

const ownGroups = (state: State) => Object.values(state.groups).some(g => !g.fromPile);

/** Sellers whose posts matter on other devices, most active first (the Swipe order). */
function postPriority(state: State): Seller[] {
  return Object.values(state.sellers)
    // Deleted accounts that left no contact are dead ends: don't spend sync space on their posts.
    .filter(s => s.posts.length && (!state.choices[s.id] || state.choices[s.id].v === 'maybe') && (!isDeleted(s) || leftContacts(s)))
    .sort((a, b) => b.total - a.total || b.last - a.last);
}

function buildList(state: State, prio: Seller[], withPosts: number, postsEach: number, textLen: number): string {
  const gids = Object.keys(state.groups);
  const gi = new Map(gids.map((g, i) => [g, i]));
  const g = gids.map(id => {
    const x = state.groups[id];
    return [id, x.name, x.type, x.username || '', x.first, x.last, x.posts, x.ranges];
  });
  const give = new Set(prio.slice(0, withPosts).map(s => s.id));
  const s = listed(state).map(x => {
    const groups: number[] = [];
    for (const [id, n] of Object.entries(x.groups)) { const i = gi.get(id); if (i != null) groups.push(i, n); }
    const posts = give.has(x.id)
      ? x.posts.filter(p => gi.has(p.g)).slice(0, postsEach).map(p => [gi.get(p.g), p.m, p.t, p.x.slice(0, textLen), p.media])
      : [];
    // Kept sellers go without posts, so they carry a link to their newest one: it may be the only way to reach them.
    const choice = state.choices[x.id]?.v;
    const link = !posts.length && (choice === 'keep' || choice === 'maybe') ? latestPostLink(state, x) || '' : '';
    return [x.id, x.name, x.total, x.first, x.last, groups, x.contacts, x.handle || '', posts, x.deleted ? 1 : 0, ...(link ? [link] : [])];
  });
  return JSON.stringify({ v: 1, g, s });
}

// Richest first; the first that fits is used. Past the last, fewer sellers get posts.
const LEVELS: [number, number][] = [[3, 400], [2, 300], [1, 300], [1, 160]];

async function fitList(state: State) {
  const prio = postPriority(state);
  const sellers = listed(state).length;
  const pack = (k: number, postsEach: number, len: number) => gzipB64(buildList(state, prio, k, postsEach, len));
  let fullLen = 0;
  for (const [postsEach, len] of LEVELS) {
    const b64 = await pack(prio.length, postsEach, len);
    if (b64.length <= CAPACITY) return { b64, sellers, withPosts: prio.length, toDecide: prio.length, postsEach };
    fullLen = b64.length;
  }
  // Even one short post each doesn't fit: give posts to the most active sellers only.
  const [postsEach, len] = LEVELS[LEVELS.length - 1];
  const bare = await pack(0, postsEach, len);
  if (bare.length > CAPACITY) throw new Error('Too many sellers to sync, even without posts.');
  let best = { b64: bare, withPosts: 0 };
  // Size grows about linearly with the number of sellers given posts: estimate, then search near it.
  const P = prio.length;
  let lo = 1, hi = P - 1;
  const guess = Math.floor(P * (CAPACITY - bare.length) / (fullLen - bare.length));
  const probes = [Math.floor(guess * 0.97), Math.min(P - 1, Math.ceil(guess * 1.03))];
  const tryK = async (k: number) => {
    const b64 = await pack(k, postsEach, len);
    if (b64.length <= CAPACITY) { if (k > best.withPosts) best = { b64, withPosts: k }; lo = Math.max(lo, k + 1); }
    else hi = Math.min(hi, k - 1);
  };
  for (const k of probes) if (k >= lo && k <= hi) await tryK(k);
  // Stop when within 0.5% of the best possible: close enough, and each try costs a full compression.
  while (lo <= hi && hi - lo > Math.max(20, P * 0.005)) await tryK((lo + hi) >> 1);
  const at = prio[best.withPosts - 1];
  return { ...best, sellers, toDecide: P, postsEach, ...(at ? { cut: [at.total, at.last] as [number, number] } : {}) };
}

/**
 * The last list was trimmed to fit, and enough of those sellers have been decided since (on any
 * device) that a new list would carry more posts.
 */
function roomFreed(state: State): boolean {
  const sent = state.sync.sent;
  if (!sent || (sent.withPosts >= sent.toDecide && sent.postsEach >= LEVELS[0][0])) return false;
  const decided = sent.toDecide - postPriority(state).length;
  return decided >= Math.max(100, sent.withPosts * 0.05);
}

/**
 * Someone you kept (or put in Maybe) went out in the last list with neither posts nor a link, so other
 * devices have no way to reach them: they were undecided then, and their posts didn't fit. Lists sent by
 * versions that didn't send links count too.
 */
export function linksOwed(state: State): boolean {
  const sent = state.sync.sent;
  if (!sent) return false;
  const hadPosts = (s: Seller) => (!isDeleted(s) || leftContacts(s)) && (sent.withPosts >= sent.toDecide
    || (!!sent.cut && (s.total > sent.cut[0] || (s.total === sent.cut[0] && s.last >= sent.cut[1]))));
  return Object.entries(state.choices).some(([id, c]) => {
    const s = c.v === 'skip' ? undefined : state.sellers[id];
    if (!s || s.added || s.fromPile || !latestPostLink(state, s)) return false;
    return !sent.built || (c.at >= sent.built && !hadPosts(s));
  });
}

let sending = false;
let listVersion = 0;
let sendTimer: ReturnType<typeof setTimeout> | undefined;

/** Call when this device's own sellers or groups change (load, forget, username, restore). */
export function markListChanged() {
  listVersion++;
  update(s => { s.sync.pileDirty = true; }, { sellers: false });
  if (!pileSupported || !ownGroups(getState())) return;
  clearTimeout(sendTimer);
  sendTimer = setTimeout(() => { void sendList(); }, 2000);
}

/** Send this device's seller list to Telegram so other devices can swipe it. */
export async function sendList(): Promise<void> {
  if (!pileSupported || sending || !isActiveTab()) return;
  sending = true;
  const startedAt = listVersion;
  let lifts = 0;
  try {
    setStatus({ phase: 'preparing' });
    await sleep(30); // let the status paint before the compression work
    const state = getState();
    lifts = skipsLifted();
    const built = Date.now();
    const fit = await fitList(state);
    const pieces: string[] = [];
    for (let i = 0; i < fit.b64.length; i += PIECE) pieces.push(fit.b64.slice(i, i + PIECE));
    let done = 0;
    setStatus({ phase: 'sending', done, total: pieces.length });
    await pool(pieces.map((p, i) => [i, p] as const), 4, async ([i, p]) => {
      if (!isActiveTab()) throw new Error('the app was opened in another tab'); // that tab sends the list
      await retry(() => setItem('p' + i, p));
      setStatus({ phase: 'sending', done: ++done, total: pieces.length });
    });
    const stale = (await getKeys()).filter(k => /^p\d+$/.test(k) && Number(k.slice(1)) >= pieces.length);
    await removeMany(stale);
    const manifest: Manifest = {
      v: 1, id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), at: Date.now(),
      n: pieces.length, len: fit.b64.length, sum: hash32(fit.b64),
      sellers: fit.sellers, withPosts: fit.withPosts, toDecide: fit.toDecide, postsEach: fit.postsEach,
    };
    await retry(() => setItem('pm', JSON.stringify(manifest)));
    update(s => {
      s.sync.pileId = manifest.id;
      s.sync.sentAt = manifest.at;
      s.sync.sent = { sellers: manifest.sellers, withPosts: manifest.withPosts, toDecide: manifest.toDecide, postsEach: manifest.postsEach, built, ...(fit.cut ? { cut: fit.cut } : {}) };
      if (skipsLifted() !== lifts) s.sync.pileDirty = true;
      else if (listVersion === startedAt) s.sync.pileDirty = false;
    }, { sellers: false, immediate: true });
    setStatus({ phase: 'idle' });
  } catch (e) {
    setStatus({ phase: 'error', message: `Couldn't send to Telegram: ${(e as Error).message}. Try Send now again.` });
  } finally {
    sending = false;
  }
  if (getState().sync.pileDirty && listVersion !== startedAt) markListChanged();
}

function cleanRanges(v: unknown): [number, number][] {
  return (Array.isArray(v) ? v : [])
    .filter((r): r is [number, number] => Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1]))
    .map(r => [r[0], r[1]]);
}

/** Merge a received seller list. Synced sellers are replaced (keeping posts the list left out); this device's own exports are only topped up. */
function mergeList(state: State, raw: unknown): number {
  const r = obj(raw);
  const gRows = Array.isArray(r.g) ? r.g : [];
  const sRows = Array.isArray(r.s) ? r.s : [];
  const gidAt: string[] = [];
  const seenG = new Set<string>(), seenS = new Set<string>();

  for (const row of gRows) {
    const [id, name, type, username, first, last, posts, ranges] = Array.isArray(row) ? row : [];
    const gid = str(id, 40);
    gidAt.push(/^-?\d+$/.test(gid) ? gid : '');
    if (!gidAt[gidAt.length - 1]) continue;
    seenG.add(gid);
    const u = str(username, 40);
    const clean: Group = {
      id: gid, name: str(name, 300) || 'Unnamed group', type: str(type, 40), ranges: mergeRanges(cleanRanges(ranges)),
      first: num(first), last: num(last), posts: num(posts), username: isUsername(u) ? u : undefined, fromPile: 1,
    };
    const mine = state.groups[gid];
    if (!mine || mine.fromPile) state.groups[gid] = clean;
    else if (!mine.username && clean.username) mine.username = clean.username;
  }

  for (const row of sRows) {
    const [id, name, total, first, last, groups, contacts, handle, posts, deleted, link] = Array.isArray(row) ? row : [];
    const sid = str(id, 200);
    if (!/^[A-Za-z]+\d+$/.test(sid)) continue;
    seenS.add(sid);
    const counts: Record<string, number> = {};
    const g = Array.isArray(groups) ? groups : [];
    for (let i = 0; i + 1 < g.length; i += 2) { const gid = gidAt[num(g[i])]; if (gid) counts[gid] = num(g[i + 1]); }
    const ps: Post[] = (Array.isArray(posts) ? posts : []).flatMap(p => {
      if (!Array.isArray(p)) return [];
      const gid = gidAt[num(p[0])];
      return gid ? [{ g: gid, m: num(p[1]), t: num(p[2]), x: str(p[3], TEXT_LIMIT), media: p[4] ? 1 : 0, ph: '' } as Post] : [];
    });
    const h = str(handle, 40);
    const clean: Seller = {
      id: sid, name: str(name, 200) || 'Unknown seller', total: num(total), first: num(first), last: num(last),
      groups: counts, posts: ps, fromPile: 1, handle: isUsername(h) ? h : undefined, ...(deleted ? { deleted: 1 as const } : {}),
      contacts: (Array.isArray(contacts) ? contacts : []).filter((c): c is string => typeof c === 'string').slice(0, 6).map(c => c.slice(0, 60)),
    };
    const mine = state.sellers[sid];
    if (!mine || mine.fromPile) {
      // Rows without posts (already decided, or trimmed to fit) don't wipe what this device has, except
      // posts from groups the seller is no longer listed in.
      if (mine && !clean.posts.length) clean.posts = mine.posts.filter(p => counts[p.g] != null);
      clean.cloudLink = safeLink(link) || mine?.cloudLink;
      state.sellers[sid] = clean;
      continue;
    }
    for (const [gid, n] of Object.entries(counts)) {
      if (mine.groups[gid] != null) continue;
      mine.groups[gid] = n;
      mine.total += n;
      mine.posts = mine.posts.concat(ps.filter(p => p.g === gid)).sort((a, b) => b.t - a.t).slice(0, 6);
    }
    if (!mine.handle && clean.handle) mine.handle = clean.handle;
    if (clean.deleted) mine.deleted = 1;
  }

  // Drop synced groups that the sending device no longer has, and sellers missing from the list. A seller
  // with a choice (or an undone one) stays: the list leaves out skipped sellers, and the device that sent
  // it may not have known yet that you changed your mind about one.
  for (const g of Object.values(state.groups)) if (g.fromPile && !seenG.has(g.id)) delete state.groups[g.id];
  for (const s of Object.values(state.sellers)) {
    if (!s.fromPile || seenS.has(s.id)) continue;
    if (!state.choices[s.id] && !state.undone[s.id]) { delete state.sellers[s.id]; continue; }
    for (const gid of Object.keys(s.groups)) {
      if (state.groups[gid]) continue;
      s.total = Math.max(0, s.total - s.groups[gid]);
      delete s.groups[gid];
    }
    s.posts = s.posts.filter(p => state.groups[p.g]);
  }
  return seenS.size;
}

async function receiveList(force = false): Promise<boolean> {
  const raw = (await getMany(['pm'])).pm;
  if (!raw) return false;
  const m = obj((() => { try { return JSON.parse(raw); } catch { return null; } })());
  const id = str(m.id, 40), n = num(m.n), len = num(m.len), sum = num(m.sum);
  if (!id || !(n > 0) || n > MAX_KEYS || (!force && id === getState().sync.pileId)) return false;
  if (!canCompress) { onError?.('This Telegram app is too old to receive the seller list. Update Telegram.'); return false; }
  const keys = Array.from({ length: n }, (_, i) => 'p' + i);
  setStatus({ phase: 'receiving', done: 0, total: n });
  const vals = await getMany(keys, d => setStatus({ phase: 'receiving', done: d, total: n }));
  const b64 = keys.map(k => vals[k] || '').join('');
  if (b64.length !== len || hash32(b64) !== sum) {
    setStatus({ phase: 'error', message: 'Your computer is still sending the seller list. Check again in a minute.' });
    return false;
  }
  const list = JSON.parse(await gunzipB64(b64));
  let merged: [string, string][] = [];
  update(s => {
    const count = mergeList(s, list);
    merged = matchAdded(s, []);
    forgetSkipped(s);
    s.sync.pileId = id;
    s.sync.receivedAt = Date.now();
    s.sync.received = count;
  }, { immediate: true });
  pushMerged(merged);
  return true;
}

// ---------- start-up and manual sync ----------

let syncing = false;

/**
 * Pull choices, notes and any newer seller list; push what only this device has; send this
 * device's list if it changed. Returns true when a seller list arrived.
 */
export async function cloudSync(opts: { force?: boolean } = {}): Promise<boolean> {
  if (!CLOUD || syncing) return false;
  syncing = true;
  let received = false;
  let listMissing = false;
  try {
    setStatus({ phase: 'checking' });
    const keys = await getKeys();

    // The first version stored one key per seller. Merge those, then free the keys.
    const legacy = keys.filter(k => k.startsWith('c_'));
    if (legacy.length) {
      const vals = await getMany(legacy);
      update(s => {
        for (const raw of Object.values(vals)) { try { mergeRemote(s, JSON.parse(raw)); } catch { /* skip */ } }
        forgetSkipped(s);
      });
      saveNow();
      await removeMany(legacy);
    }

    // Pieces beyond the current layout (from an earlier version) would crowd out choice slots.
    const extra = keys.filter(k => /^p\d+$/.test(k) && Number(k.slice(1)) >= MAX_PIECES);
    if (extra.length) {
      await removeMany([...extra, 'pm']); // the list is incomplete without them; it is sent again below
      if (keys.includes('pm')) keys.splice(keys.indexOf('pm'), 1);
    }

    const present = keys.filter(isSlotKey);
    const vals = await getMany(present);
    const remote: Record<string, Slot> = {};
    for (const k of ALL_SLOTS) remote[k] = await unpackSlot(vals[k]);
    update(s => { for (const k of present) mergeSlot(s, k, remote[k]); forgetSkipped(s); }, { sellers: 'lazy' });
    const state = getState();
    for (const k of ALL_SLOTS) if (!sameSlot(buildSlot(state, k), remote[k])) dirty.add(k);
    await flushSlots();

    if (keys.includes('pm')) received = await receiveList(opts.force);
    else listMissing = true;
    if (status.phase !== 'error') setStatus({ phase: 'idle' });
  } catch (e) {
    setStatus({ phase: 'error', message: `Telegram sync failed: ${(e as Error).message}` });
  } finally {
    syncing = false;
  }
  const s = getState();
  if (pileSupported && ownGroups(s) && (s.sync.pileDirty || listMissing || roomFreed(s) || linksOwed(s))) void sendList();
  return received;
}

export async function cloudEraseAll() {
  if (!CLOUD) return;
  dirty.clear(); // nothing left to send
  clearTimeout(flushTimer);
  try { await removeMany(await getKeys()); } catch { /* best effort */ }
}
