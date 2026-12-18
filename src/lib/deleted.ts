// Deleted accounts: which ones left a way to reach them (a phone number or @username in their
// posts), and which live sellers share that contact, i.e. are probably the same person on a new account.
import { getQueueVersion } from './store';
import type { Seller, State } from './types';

const DELETED_NAME = /^deleted account$/i;

export const isDeleted = (s: Seller) => !!s.deleted || DELETED_NAME.test(s.name);

/** Comparable forms of a contact: last 10 digits of a phone number, or a lower-case @handle. */
function contactKey(c: string): string | null {
  if (c.startsWith('@')) return c.length > 4 ? c.toLowerCase() : null;
  const digits = c.replace(/\D/g, '');
  return digits.length >= 10 ? 'p' + digits.slice(-10) : null;
}

function keysOf(s: Seller): string[] {
  const keys = new Set<string>();
  s.contacts.forEach(c => { const k = contactKey(c); if (k) keys.add(k); });
  if (s.handle) keys.add('@' + s.handle.toLowerCase());
  return [...keys];
}

/** A deleted account is worth a look only if it left a contact. */
export const leftContacts = (s: Seller) => keysOf(s).length > 0;

export interface DeletedInfo {
  /** Seller id -> the other sellers (deleted <-> live) who share a phone number or @username. */
  sameAs: Map<string, string[]>;
}

let cache: { v: number; info: DeletedInfo } | null = null;

// A contact shared by more than this many live sellers is probably a group admin or a shop
// everyone mentions, not one person's own number, so it isn't used for matching.
const MAX_SHARED = 3;

export function deletedInfo(state: State): DeletedInfo {
  const v = getQueueVersion();
  if (cache?.v === v) return cache.info;
  const groupHandles = new Set(Object.values(state.groups).map(g => g.username && '@' + g.username.toLowerCase()).filter(Boolean));
  const live = new Map<string, string[]>();     // contact -> live seller ids
  const dead: [string, string[]][] = [];        // deleted seller id -> contacts
  for (const s of Object.values(state.sellers)) {
    const keys = keysOf(s).filter(k => !groupHandles.has(k));
    if (!keys.length) continue;
    if (isDeleted(s)) dead.push([s.id, keys]);
    else keys.forEach(k => { const a = live.get(k); if (a) a.push(s.id); else live.set(k, [s.id]); });
  }
  const sameAs = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const l = sameAs.get(a) || [];
    if (!l.includes(b)) l.push(b);
    sameAs.set(a, l);
  };
  for (const [id, keys] of dead) {
    for (const k of keys) {
      const ids = live.get(k);
      if (!ids || ids.length > MAX_SHARED) continue;
      ids.forEach(other => { if (other !== id) { link(id, other); link(other, id); } });
    }
  }
  const info = { sameAs };
  cache = { v, info };
  return info;
}
