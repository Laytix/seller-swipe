// Deciding on sellers, notes, undo, and the swipe queue.
import { cloudPush } from './cloud';
import { getState, update } from './store';
import { haptic } from './telegram';
import type { Choice, ChoiceValue, Seller, State } from './types';

const undoStack: { id: string; prev: Choice | null }[] = [];
let pinned: string | null = null; // seller to show first after an undo

export const canUndo = () => undoStack.length > 0;
export const clearUndo = () => { undoStack.length = 0; pinned = null; };
export const unpin = () => { pinned = null; };

export function queue(state: State): Seller[] {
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
  update(s => { s.choices[id] = { v, at: Date.now() }; });
  cloudPush(id);
  haptic(v === 'keep' ? 'medium' : 'light');
}

/** Returns false when there was nothing to undo. */
export function undo(): boolean {
  const u = undoStack.pop();
  if (!u) return false;
  update(s => {
    if (u.prev) s.choices[u.id] = u.prev;
    else delete s.choices[u.id];
  });
  pinned = u.prev ? null : u.id;
  cloudPush(u.id);
  haptic('light');
  return true;
}

let noteTimer: ReturnType<typeof setTimeout> | undefined;
export function setNote(id: string, text: string) {
  update(s => { s.notes[id] = { t: text, at: Date.now() }; });
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => cloudPush(id), 400);
}
