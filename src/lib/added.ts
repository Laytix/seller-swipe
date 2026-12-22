// Sellers you add by hand (Add seller), for groups that can't be exported ("Restrict saving content").
// Each one has an id made from what you gave, so adding the same person twice, or on two devices,
// gives one seller: m_<username> or m_l<hash of the message link>.
// When a later export includes them (same username, or the very message you linked to), they're
// merged into that seller: choice, note and tags carry over.
import { hash32 } from './pack';
import type { Seller, State } from './types';
import { isUsername } from './util';

export const isAdded = (s: Seller | undefined) => !!s?.added;
export const ADDED_ID = /^m_[a-z0-9_]{1,40}$/;

export interface ParsedInput {
  handle?: string;         // their username
  link?: string;           // a message of theirs
  groupUser?: string;      // public group in the link
  gid?: string;            // private group id in the link (t.me/c/<id>/…)
  mid?: number;            // message id in the link
}

/**
 * "@name", "name", "t.me/name" -> a username.
 * "t.me/group/123", "t.me/group/5/123" (topic), "t.me/c/1234/123" -> a message link.
 */
export function parseInput(raw: string): ParsedInput | null {
  const t = raw.trim().replace(/^(https?:\/\/)?(www\.)?(t\.me|telegram\.me)\//i, 'T/');
  if (!t) return null;
  if (!t.startsWith('T/')) {
    const h = t.replace(/^@/, '');
    return isUsername(h) ? { handle: h } : null;
  }
  const path = t.slice(2).replace(/[?#].*$/, '').replace(/\/+$/, '');
  const parts = path.split('/');
  if (parts.length === 1) return isUsername(parts[0]) ? { handle: parts[0] } : null;
  if (parts[0] === 'c' && /^\d+$/.test(parts[1] || '') && parts.length >= 3) {
    const mid = Number(parts[parts.length - 1]);
    if (!/^\d+$/.test(parts[parts.length - 1]) || parts.length > 4) return null;
    return { link: `https://t.me/${path}`, gid: parts[1], mid };
  }
  if (isUsername(parts[0]) && parts.length <= 3 && parts.slice(1).every(p => /^\d+$/.test(p))) {
    return { link: `https://t.me/${path}`, groupUser: parts[0], mid: Number(parts[parts.length - 1]) };
  }
  return null;
}

export const addedId = (p: ParsedInput) =>
  p.handle ? 'm_' + p.handle.toLowerCase() : 'm_l' + hash32(p.link || '').toString(36);

/** The loaded group a parsed link points into, if any. */
export function groupOfLink(state: State, p: ParsedInput) {
  if (p.gid) return state.groups[p.gid];
  if (p.groupUser) {
    const u = p.groupUser.toLowerCase();
    return Object.values(state.groups).find(g => g.username?.toLowerCase() === u);
  }
  return undefined;
}

/** A loaded (not added) seller who already uses this username. */
export function sellerWithHandle(state: State, handle: string): Seller | undefined {
  const h = handle.toLowerCase();
  const hits = Object.values(state.sellers).filter(s => !s.added && s.handle?.toLowerCase() === h);
  return hits.length === 1 ? hits[0] : undefined;
}

/** Make or update an added seller in the state. */
export function putAdded(state: State, f: { id: string; name: string; handle?: string; link?: string; where?: string; gid?: string; at: number }) {
  const prev = state.sellers[f.id];
  state.sellers[f.id] = {
    id: f.id, name: f.name, groups: f.gid ? { [f.gid]: 0 } : {}, posts: [], total: 0, first: 0, last: 0, contacts: [],
    handle: f.handle, cloudLink: f.link || prev?.cloudLink, added: f.at, where: f.where || undefined,
  };
  delete state.removed[f.id];
}

export function removeAddedFrom(state: State, id: string, at: number) {
  if (!state.sellers[id]?.added) return;
  delete state.sellers[id];
  state.removed[id] = at;
}

/**
 * Clear a seller's choice, note and tags. What was synced is marked as cleared rather than just
 * deleted: otherwise the copy in Telegram would come back on the next sync.
 */
export function clearSaved(state: State, id: string, at: number) {
  if (state.choices[id]) { delete state.choices[id]; state.undone[id] = at; }
  if (state.notes[id]) state.notes[id] = { t: '', at };
  if (state.tags[id]) state.tags[id] = { t: [], at };
}

/**
 * Move an added seller's choice, note and tags onto the real seller an export found, then remove
 * the added one. The newer choice wins; notes are joined; tags are combined.
 */
export function mergeInto(state: State, fromId: string, toId: string, now: number) {
  const from = state.sellers[fromId], to = state.sellers[toId];
  if (!from?.added || !to || from === to) return;
  const c = state.choices[fromId];
  if (c && (!state.choices[toId] || state.choices[toId].at < c.at)) { state.choices[toId] = { v: c.v, at: now }; delete state.undone[toId]; }
  const n = state.notes[fromId]?.t.trim();
  if (n) {
    const mine = state.notes[toId]?.t.trim() || '';
    state.notes[toId] = { t: mine && !mine.includes(n) ? `${mine}\n${n}` : mine || n, at: now };
  }
  const tags = state.tags[fromId]?.t;
  if (tags?.length) state.tags[toId] = { t: [...new Set([...(state.tags[toId]?.t ?? []), ...tags])].sort(), at: now };
  if (!to.handle && from.handle) to.handle = from.handle;
  if (!to.cloudLink && from.cloudLink) to.cloudLink = from.cloudLink;
  removeAddedFrom(state, fromId, now);
  clearSaved(state, fromId, now);
}

/** Added sellers whose message link points at a message in this group: "<msg id>" -> added seller id. */
export function linkedMessages(state: State, gid: string): Map<number, string> {
  const g = state.groups[gid];
  const out = new Map<number, string>();
  for (const s of Object.values(state.sellers)) {
    if (!s.added || !s.cloudLink) continue;
    const p = parseInput(s.cloudLink);
    if (!p?.mid) continue;
    if (p.gid === gid || (p.groupUser && g?.username && p.groupUser.toLowerCase() === g.username.toLowerCase())) out.set(p.mid, s.id);
  }
  return out;
}

/**
 * After an export: merge added sellers into the loaded sellers that are clearly them.
 * `byMessage` pairs come from the exact message you linked to; usernames match only when exactly
 * one loaded seller uses that username (a handle many sellers mention is a shop or an admin).
 * Returns [added id, real id] pairs.
 */
export function matchAdded(state: State, byMessage: [string, string][]): [string, string][] {
  const pairs: [string, string][] = [];
  const now = Date.now();
  for (const [from, to] of byMessage) {
    if (state.sellers[from]?.added && state.sellers[to] && !state.sellers[to].added) { mergeInto(state, from, to, now); pairs.push([from, to]); }
  }
  for (const s of Object.values(state.sellers)) {
    if (!s.added || !s.handle) continue;
    const real = sellerWithHandle(state, s.handle);
    if (real) { mergeInto(state, s.id, real.id, now); pairs.push([s.id, real.id]); }
  }
  return pairs;
}
