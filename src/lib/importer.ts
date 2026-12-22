// Reads Telegram Desktop "Export chat history" JSON into the store.
import { linkedMessages, matchAdded } from './added';
import { addPhoto, photoKey } from './photos';
import { getState, saveNow, update } from './store';
import type { Group, Seller, State } from './types';
import { isUsername, plural } from './util';

const KEEP_POSTS = 6;   // posts kept per seller (newest first)
const MAX_TEXT = 700;   // characters kept per post
export const TEXT_LIMIT = MAX_TEXT;

// Shapes we read from an export. Everything is optional: exports vary by version and chat type.
type TextPart = string | { type?: string; text?: string };
interface RawMessage {
  id?: number | string;
  type?: string;
  date?: string;
  date_unixtime?: string;
  from?: string | null;
  from_id?: string;
  text?: string | TextPart[];
  text_entities?: { type?: string; text?: string }[];
  photo?: string;
  thumbnail?: string;
  file?: string;
  media_type?: string;
}
interface RawChat { id?: number | string; name?: string; type?: string; messages?: RawMessage[] }

export type FindPhoto = ((relPath: string) => File | null) | null;

export interface ImportStats {
  groups: string[]; newPosts: number; newSellers: number; errors: string[];
  /** [added seller, exported seller] whose message you linked to was found. */
  byMessage: [string, string][];
  /** Sellers you added that this load found and merged: [added id, real id]. */
  merged: [string, string][];
}

function flattenText(text: RawMessage['text']): string {
  if (typeof text === 'string') return text;
  if (Array.isArray(text)) return text.map(p => (typeof p === 'string' ? p : p?.text || '')).join('');
  return '';
}

function contactsFrom(m: RawMessage): string[] {
  const ents = Array.isArray(m.text_entities) ? m.text_entities
    : Array.isArray(m.text) ? m.text.filter((p): p is { type?: string; text?: string } => !!p && typeof p === 'object') : [];
  const out: string[] = [];
  for (const e of ents) {
    if (!e || typeof e.text !== 'string') continue;
    if (e.type === 'mention' || e.type === 'phone') out.push(e.text.trim());
  }
  return out;
}

const usable = (p: unknown): p is string => typeof p === 'string' && !!p && !p.startsWith('(');

/** A single-chat export has `messages`; a whole-account export has `chats.list`. */
function chatsIn(json: unknown): RawChat[] | null {
  const j = json as { messages?: unknown; chats?: { list?: unknown } } | null;
  if (j && Array.isArray(j.messages)) return [j as RawChat];
  if (j && j.chats && Array.isArray(j.chats.list)) {
    return (j.chats.list as RawChat[]).filter(c => Array.isArray(c.messages) && /group|channel/.test(c.type || ''));
  }
  return null;
}

export const inRanges = (ranges: [number, number][], id: number) => ranges.some(([a, b]) => id >= a && id <= b);

export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

// ---- Guessing a seller's own @username from their posts ----
// Exports don't include usernames. Sellers often write "DM @me" or repeat the same handle,
// so each mention scores 1, and 2 more when it follows a contact word.
export const DELETED_NAME = /^deleted account$/i;

const CONTACT_WORDS = /(dm|inbox|pm|contact|message|msg|chat|call|text|reach|order|whatsapp|telegram|tg)\b[^@\n]{0,15}$/i;
const MAX_HANDLES = 8;

function scoreHandles(s: Seller, text: string, mentions: string[]) {
  const seen = new Set<string>();
  for (const m of mentions) {
    if (!m.startsWith('@')) continue;
    const handle = m.slice(1).toLowerCase();
    if (!isUsername(handle) || handle.endsWith('bot') || seen.has(handle)) continue;
    seen.add(handle);
    const at = text.toLowerCase().indexOf('@' + handle);
    const before = at > 0 ? text.slice(Math.max(0, at - 30), at) : '';
    const h = s.handles || (s.handles = {});
    h[handle] = (h[handle] || 0) + 1 + (CONTACT_WORDS.test(before) ? 2 : 0);
  }
}

function pickHandle(s: Seller) {
  const entries = Object.entries(s.handles || {}).sort((a, b) => b[1] - a[1]);
  if (entries.length > MAX_HANDLES) s.handles = Object.fromEntries(entries.slice(0, MAX_HANDLES));
  const best = entries[0];
  // Needs a contact word, or the same handle in at least two posts.
  if (best && best[1] >= 2) s.handle = best[0];
  else delete s.handle;
}

function trimPosts(s: Seller) {
  s.posts.sort((a, b) => b.t - a.t);
  if (s.posts.length > KEEP_POSTS) s.posts.length = KEEP_POSTS;
}

function importChat(state: State, chat: RawChat, findPhoto: FindPhoto, stats: ImportStats) {
  const gid = String(chat.id ?? '').replace(/^-100/, '');
  if (!gid) throw new Error('chat has no id');
  const g: Group = state.groups[gid] || (state.groups[gid] = { id: gid, name: '', type: '', ranges: [], first: 0, last: 0, posts: 0 });
  g.name = chat.name || g.name || 'Unnamed group';
  g.type = chat.type || g.type;

  let minId = Infinity, maxId = -Infinity;
  const touched = new Set<Seller>();
  const linked = linkedMessages(state, gid);
  // Sellers saved before usernames were collected (no `handles` yet): score every message once,
  // even ones already counted, so re-loading an old export fills in their usernames.
  const backfill = new Set<Seller>();

  for (const m of chat.messages || []) {
    if (!m || m.type !== 'message' || !m.from_id) continue;
    const mid = Number(m.id);
    if (!Number.isFinite(mid)) continue;
    if (mid < minId) minId = mid;
    if (mid > maxId) maxId = mid;

    const t = m.date_unixtime ? Number(m.date_unixtime) : Math.floor(Date.parse(m.date || '') / 1000) || 0;
    if (t) {
      g.first = g.first ? Math.min(g.first, t) : t;
      g.last = Math.max(g.last || 0, t);
    }

    const text = flattenText(m.text).trim();
    const hasMedia = !!(m.photo || m.thumbnail || m.file);
    if (m.media_type === 'sticker' || (!text && !hasMedia)) continue;

    const photoRel = usable(m.photo) ? m.photo : usable(m.thumbnail) ? m.thumbnail : '';
    if (photoRel && findPhoto) {
      const f = findPhoto(photoRel);
      if (f) addPhoto(photoKey(gid, mid), f);
    }

    const sid = String(m.from_id);
    const addedHere = linked.get(mid);
    if (addedHere) stats.byMessage.push([addedHere, sid]);
    // Exports show a deleted sender as "Deleted Account" (or with no name).
    const goneNow = !m.from || DELETED_NAME.test(m.from);
    let s = state.sellers[sid];
    if (!s) {
      s = state.sellers[sid] = { id: sid, name: m.from || 'Deleted Account', groups: {}, posts: [], total: 0, first: t, last: 0, contacts: [] };
      stats.newSellers++;
    }
    if (goneNow && sid.startsWith('user')) s.deleted = 1;

    const mentions = contactsFrom(m);
    if (!touched.has(s) && s.handles === undefined && s.total > 0) backfill.add(s);

    // Count each message once, even when exports overlap.
    if (!inRanges(g.ranges, mid)) {
      s.total++;
      s.groups[gid] = (s.groups[gid] || 0) + 1;
      g.posts++;
      stats.newPosts++;
      scoreHandles(s, text, mentions);
    } else {
      if (s.groups[gid] == null) s.groups[gid] = 0;
      if (backfill.has(s)) scoreHandles(s, text, mentions);
    }

    // Keep the last real name of a deleted account, so you can still tell who it was.
    if (t >= (s.last || 0)) { s.last = t; if (m.from && !goneNow) s.name = m.from; }
    if (t && (!s.first || t < s.first)) s.first = t;

    // Skipped sellers don't keep posts (counts, dates and contacts are still updated).
    if (state.choices[sid]?.v !== 'skip' && !s.posts.some(p => p.g === gid && p.m === mid)) {
      delete s.forgot;
      s.posts.push({ g: gid, m: mid, t, x: text.slice(0, MAX_TEXT), media: hasMedia ? 1 : 0, ph: photoRel });
      if (s.posts.length > KEEP_POSTS * 3) trimPosts(s);
    }
    for (const c of mentions) {
      if (!s.contacts.includes(c) && s.contacts.length < 6) s.contacts.push(c);
    }
    touched.add(s);
  }

  touched.forEach(s => {
    if (!s.handles) s.handles = {}; // marks the seller as scored, so later loads only add new messages
    trimPosts(s);
    pickHandle(s);
  });
  if (maxId >= minId) g.ranges = mergeRanges(g.ranges.concat([[minId, maxId]]));
  g.loadedAt = Date.now();
  stats.groups.push(g.name);
}

export async function importFiles(
  entries: { file: File; findPhoto: FindPhoto }[],
  onProgress: (msg: string) => void,
): Promise<ImportStats> {
  const stats: ImportStats = { groups: [], newPosts: 0, newSellers: 0, errors: [], byMessage: [], merged: [] };
  for (const { file, findPhoto } of entries) {
    onProgress(`Reading ${file.name}…`);
    try {
      const chats = chatsIn(JSON.parse(await file.text()));
      if (!chats) throw new Error('no messages found');
      update(s => chats.forEach(c => importChat(s, c, findPhoto, stats)));
    } catch (e) {
      stats.errors.push(`${file.webkitRelativePath || file.name}: ${(e as Error).message}`);
    }
  }
  // Sellers you added by hand who turn out to be in this export.
  if (stats.groups.length) update(s => { stats.merged = matchAdded(s, stats.byMessage); });
  saveNow();
  return stats;
}

/** Build import entries from a folder pick (one or more ChatExport folders). */
export function entriesFromFolder(files: File[]) {
  const byPath = new Map(files.map(f => [f.webkitRelativePath || f.name, f]));
  return files.filter(f => f.name === 'result.json').map(file => {
    const dir = (file.webkitRelativePath || file.name).slice(0, -'result.json'.length);
    return { file, findPhoto: (rel: string) => byPath.get(dir + rel) || null };
  });
}

export function summarize(stats: ImportStats): { headline: string; full: string } {
  const parts: string[] = [];
  let headline = '';
  if (stats.groups.length) {
    headline = `Loaded ${stats.groups.length === 1 ? stats.groups[0] : plural(stats.groups.length, 'group')}: ` +
      `${plural(stats.newPosts, 'new post')}, ${plural(stats.newSellers, 'new seller')}.`;
    parts.push(headline);
  }
  if (stats.merged.length) {
    parts.push(`${plural(stats.merged.length, 'seller')} you added ${stats.merged.length === 1 ? 'was' : 'were'} in this export and now ${stats.merged.length === 1 ? 'has' : 'have'} their posts, with your choice, note and tags kept.`);
  }
  if (stats.errors.length) parts.push(`Couldn't read ${stats.errors.join('; ')}. Make sure the export format was JSON.`);
  return { headline, full: parts.join(' ') };
}

/** Remove a group's posts; sellers with nothing left and no choice/note go too, unless you added them by hand. */
export function forgetGroup(gid: string) {
  update(state => {
    for (const s of Object.values(state.sellers)) {
      if (s.groups[gid] == null) continue;
      s.total = Math.max(0, s.total - (s.groups[gid] || 0));
      delete s.groups[gid];
      s.posts = s.posts.filter(p => p.g !== gid);
      if (!s.added && !Object.keys(s.groups).length && !state.choices[s.id] && !state.notes[s.id]) delete state.sellers[s.id];
    }
    delete state.groups[gid];
  }, { immediate: true });
}

/** Save a public group's @username (accepts "name", "@name" or a t.me link). Returns false if it isn't valid. */
export function setGroupUsername(gid: string, input: string): boolean {
  const raw = input.trim()
    .replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');
  if (raw && !isUsername(raw)) return false;
  update(state => {
    const g = state.groups[gid];
    if (!g) return;
    if (raw) g.username = raw; else delete g.username;
  }, { immediate: true });
  return true;
}

export const sellersInGroup =(gid: string) => Object.values(getState().sellers).filter(s => s.groups[gid] != null).length;
