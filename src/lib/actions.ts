// Deciding on sellers, notes, undo, and the swipe queue.
import { addedId, clearSaved, groupOfLink, parseInput, putAdded, removeAddedFrom, sellerWithHandle } from './added';
import { pushAdded, pushChoice, pushNote, pushTags } from './cloud';
import { isDeleted, leftContacts } from './deleted';
import { forgetPosts, skipLifted } from './forget';
import { getQueueVersion, getState, update } from './store';
import { haptic } from './telegram';
import { cleanTag, MAX_TAGS, type Choice, type ChoiceValue, type Post, type Seller, type State } from './types';

// A Skip deletes the seller's posts; the undo entry keeps them in memory so Undo can put them back.
const undoStack: { id: string; prev: Choice | null; posts?: Post[]; link?: string }[] = [];
let pinned: string | null = null; // seller to show first after an undo

export const canUndo = () => undoStack.length > 0;
export const clearUndo = () => { undoStack.length = 0; pinned = null; };
export const unpin = () => { pinned = null; };

// Sorting tens of thousands of sellers on every render (e.g. each keystroke in a note) is slow on
// phones, so the order is cached until something that affects it changes.
let cached: { key: string; list: Seller[]; hidden: number; deletedHidden: number } | null = null;

function cachedQueue(state: State) {
  const key = `${getQueueVersion()}|${pinned}`;
  if (cached?.key !== key) cached = { key, ...buildQueue(state) };
  return cached;
}

/**
 * When the newest loaded post was made (unix seconds). "Active in the last N days" counts back from
 * here rather than from today, so an export from a while ago still filters sensibly.
 */
export function newestPost(state: State): number {
  let t = 0;
  for (const g of Object.values(state.groups)) if (g.last > t) t = g.last;
  return Math.min(t || Date.now() / 1000, Date.now() / 1000);
}

/** Sellers left to swipe, in order, after the Group / Posts / Active filters. */
export const queue = (state: State): Seller[] => cachedQueue(state).list;
/** How many sellers left to decide the Posts / Active filters are hiding. */
export const hiddenByFilters = (state: State): number => cachedQueue(state).hidden;
/** How many deleted accounts left to decide the Accounts filter is hiding. */
export const deletedHidden = (state: State): number => cachedQueue(state).deletedHidden;

/** Whether the Accounts filter lets this seller through. */
export function accountsOk(state: State, s: Seller): boolean {
  const a = state.prefs.accounts;
  if (a === 'all') return true;
  const gone = isDeleted(s);
  if (a === 'live') return !gone;
  if (a === 'deleted') return gone && leftContacts(s);
  return !gone || leftContacts(s); // 'useful'
}

function buildQueue(state: State): { list: Seller[]; hidden: number; deletedHidden: number } {
  const { group: gf, minPosts, days, accounts } = state.prefs;
  const since = days > 0 ? newestPost(state) - days * 86400 : 0;
  let hidden = 0, deletedHidden = 0;
  const list = Object.values(state.sellers).filter(s => {
    if (state.choices[s.id] || (!s.posts.length && !s.added) || (gf !== 'all' && s.groups[gf] == null)) return false;
    if (s.added) return true; // you added them on purpose: no Posts / Active / Accounts filters
    if (!accountsOk(state, s)) { if (accounts !== 'deleted') deletedHidden++; return false; }
    if (s.total < minPosts || s.last < since) { hidden++; return false; }
    return true;
  });
  if (state.prefs.sort === 'recent') list.sort((a, b) => b.last - a.last);
  else list.sort((a, b) => b.total - a.total || b.last - a.last);
  // Sellers you added come first, newest added first.
  const added = list.filter(s => s.added).sort((a, b) => (b.added || 0) - (a.added || 0));
  if (added.length) { const rest = list.filter(s => !s.added); list.length = 0; list.push(...added, ...rest); }
  if (pinned) {
    const i = list.findIndex(s => s.id === pinned);
    if (i > 0) list.unshift(list.splice(i, 1)[0]);
  }
  return { list, hidden, deletedHidden };
}

export function decide(id: string, v: ChoiceValue) {
  const state = getState();
  if (!state.sellers[id]) return;
  const seller = state.sellers[id];
  const forget = v === 'skip' && seller.posts.length > 0;
  undoStack.push({
    id, prev: state.choices[id] ? { ...state.choices[id] } : null,
    ...(forget ? { posts: seller.posts, link: seller.cloudLink } : {}),
  });
  if (undoStack.length > 50) undoStack.shift();
  if (pinned === id) pinned = null;
  update(s => {
    if (v !== 'skip') skipLifted(s, s.choices[id]);
    s.choices[id] = { v, at: Date.now() };
    delete s.undone[id];
    if (forget) forgetPosts(s, s.sellers[id]);
  }, { sellers: forget ? 'lazy' : false });
  pushChoice(id);
  haptic(v === 'keep' ? 'medium' : 'light');
}

/** Returns false when there was nothing to undo. */
export function undo(): boolean {
  const u = undoStack.pop();
  if (!u) return false;
  const restore = u.posts && u.prev?.v !== 'skip' ? u.posts : undefined;
  update(s => {
    // Re-stamp with the current time so other devices see this as the newest change.
    if (u.prev?.v !== 'skip') skipLifted(s, s.choices[u.id]);
    if (u.prev) s.choices[u.id] = { v: u.prev.v, at: Date.now() };
    else { delete s.choices[u.id]; s.undone[u.id] = Date.now(); }
    const seller = s.sellers[u.id];
    if (restore && seller && !seller.posts.length) {
      seller.posts = restore;
      seller.cloudLink = u.link;
      delete seller.forgot;
    }
  }, { sellers: restore ? 'lazy' : false });
  pinned = u.prev ? null : u.id;
  pushChoice(u.id);
  haptic('light');
  return true;
}

let noteTimer: ReturnType<typeof setTimeout> | undefined;
export function setNote(id: string, text: string) {
  update(s => { s.notes[id] = { t: text, at: Date.now() }; }, { sellers: false, queue: false });
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => pushNote(id), 400);
}

/** Replace a seller's tags. */
export function setTags(id: string, tags: string[]) {
  const clean = [...new Set(tags.map(cleanTag).filter(Boolean))].slice(0, MAX_TAGS).sort();
  update(s => { s.tags[id] = { t: clean, at: Date.now() }; }, { sellers: false, queue: false });
  pushTags(id);
}

export const addTag = (state: State, id: string, tag: string) => setTags(id, [...(state.tags[id]?.t ?? []), tag]);
export const removeTag = (state: State, id: string, tag: string) => setTags(id, (state.tags[id]?.t ?? []).filter(t => t !== tag));

/** Every tag in use, most used first. */
export function allTags(state: State): { tag: string; n: number }[] {
  const n = new Map<string, number>();
  for (const [id, ts] of Object.entries(state.tags)) {
    if (!state.sellers[id]) continue;
    ts.t.forEach(t => n.set(t, (n.get(t) || 0) + 1));
  }
  return [...n].map(([tag, c]) => ({ tag, n: c })).sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag));
}

// ---- Sellers you add by hand ----

export type AddResult = { ok: true; id: string } | { ok: false; error: string; existing?: string };

/**
 * Add (or update) a seller by their @username or a link to one of their messages.
 * `put`: leave them to swipe, or file them straight under Keep or Maybe.
 */
export function addSeller(f: { input: string; name: string; where: string; put: 'todo' | ChoiceValue; editing?: string }): AddResult {
  const p = parseInput(f.input);
  if (!p) return { ok: false, error: 'Paste their @username, or a link to one of their messages (long-press the message → Copy link).' };
  const state = getState();
  const id = addedId(p);
  if (p.handle) {
    const real = sellerWithHandle(state, p.handle);
    if (real) return { ok: false, error: `@${p.handle} is already in your list as ${real.name}.`, existing: real.id };
  }
  const name = f.name.trim().slice(0, 200) || (p.handle ? '@' + p.handle : '');
  if (!name) return { ok: false, error: 'Add their name, so you can tell who they are.' };
  const existing = state.sellers[id];
  if (existing && !existing.added) return { ok: false, error: `Already in your list as ${existing.name}.`, existing: id };
  if (existing && f.editing !== id) return { ok: false, error: `You've already added ${existing.name}.`, existing: id };
  const g = groupOfLink(state, p);
  const now = Date.now();
  update(s => {
    // Editing changed the username or link: the seller gets a new id, so move what you'd saved.
    if (f.editing && f.editing !== id && s.sellers[f.editing]?.added) {
      for (const k of ['choices', 'notes', 'tags'] as const) {
        const v = s[k][f.editing];
        if (v) { (s[k] as Record<string, unknown>)[id] = { ...v, at: now }; }
      }
      clearSaved(s, f.editing, now);
      removeAddedFrom(s, f.editing, now);
    }
    putAdded(s, { id, name, handle: p.handle, link: p.link, where: f.where.trim().slice(0, 120) || g?.name, gid: g?.id, at: now });
    if (f.put !== 'todo') { s.choices[id] = { v: f.put, at: now }; delete s.undone[id]; }
    else if (f.editing && s.choices[id]) { delete s.choices[id]; s.undone[id] = now; } // back to Swipe
  }, { immediate: true });
  pushAdded(id);
  if (f.editing && f.editing !== id) { pushAdded(f.editing); pushChoice(f.editing); pushNote(f.editing); pushTags(f.editing); }
  if (f.put !== 'todo' || f.editing) { pushChoice(id); pushNote(id); pushTags(id); }
  return { ok: true, id };
}

/** Remove a seller you added (their choice, note and tags go with them). */
export function removeAdded(id: string) {
  update(s => {
    const now = Date.now();
    removeAddedFrom(s, id, now);
    clearSaved(s, id, now);
  }, { immediate: true });
  pushAdded(id); pushChoice(id); pushNote(id); pushTags(id);
}
