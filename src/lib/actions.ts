// Deciding on sellers, notes, undo, and the swipe queue.
import { pushChoice, pushNote } from './cloud';
import { getQueueVersion, getState, update } from './store';
import { haptic } from './telegram';
import type { Choice, ChoiceValue, Seller, State } from './types';

const undoStack: { id: string; prev: Choice | null }[] = [];
let pinned: string | null = null; // seller to show first after an undo

export const canUndo = () => undoStack.length > 0;
export const clearUndo = () => { undoStack.length = 0; pinned = null; };
export const unpin = () => { pinned = null; };

// Sorting tens of thousands of sellers on every render (e.g. each keystroke in a note) is slow on
// phones, so the order is cached until something that affects it changes.
let cached: { key: string; list: Seller[] } | null = null;

export function queue(state: State): Seller[] {
  const key = `${getQueueVersion()}|${pinned}`;
  if (cached?.key === key) return cached.list;
  const list = buildQueue(state);
  cached = { key, list };
  return list;
}

function buildQueue(state: State): Seller[] {
  const gf = state.prefs.group;
  const list = Object.values(state.sellers).filter(s =>
    !state.choices[s.id] && s.posts.length && (gf === 'all' || s.groups[gf] != null));
  if (state.prefs.sort === 'recent') list.sort((a, b) => b.last - a.last);
  else list.sort((a, b) => b.total - a.total || b.last - a.last);
  if (pinned) {
    const i = list.findIndex(s => s.id === pinned);
    if (i > 0) list.unshift(list.splice(i, 1)[0]);
  }
  return list;
}

export function decide(id: string, v: ChoiceValue) {
  const state = getState();
  if (!state.sellers[id]) return;
  undoStack.push({ id, prev: state.choices[id] ? { ...state.choices[id] } : null });
  if (undoStack.length > 50) undoStack.shift();
  if (pinned === id) pinned = null;
  update(s => { s.choices[id] = { v, at: Date.now() }; delete s.undone[id]; }, { sellers: false });
  pushChoice(id);
  haptic(v === 'keep' ? 'medium' : 'light');
}

/** Returns false when there was nothing to undo. */
export function undo(): boolean {
  const u = undoStack.pop();
  if (!u) return false;
  update(s => {
    // Re-stamp with the current time so other devices see this as the newest change.
    if (u.prev) s.choices[u.id] = { v: u.prev.v, at: Date.now() };
    else { delete s.choices[u.id]; s.undone[u.id] = Date.now(); }
  }, { sellers: false });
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
