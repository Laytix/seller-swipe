// Skipped sellers don't keep their posts' text on this device: only what's needed to remember
// that they're skipped (name, ID, groups, counts, contacts) and a link to their newest post.
// Runs on Skip, at startup, after sync or a restore, and when exports are loaded.
import { latestPostLink } from './links';
import type { Choice, Seller, State } from './types';

export const isSkipped = (state: State, id: string) => state.choices[id]?.v === 'skip';

let lifts = 0;
/** Goes up each time a Skip is taken back, so a list being sent meanwhile isn't counted as up to date. */
export const skipsLifted = () => lifts;

/**
 * Call when a skipped seller's choice changes to something else. The list this device last sent left
 * skipped sellers out, so it has to go again for other devices to get them back.
 */
export function skipLifted(state: State, prev: Choice | null | undefined) {
  if (prev?.v === 'skip') lifts++;
  if (prev?.v !== 'skip' || !Object.values(state.groups).some(g => !g.fromPile)) return;
  // Skipped after the list went out: it still has them. (A minute's slack for clocks that differ.)
  if (prev.at <= (state.sync.sentAt || 0) + 60_000) state.sync.pileDirty = true;
}

/** Delete one seller's posts. Returns false when there was nothing to delete. */
export function forgetPosts(state: State, s: Seller): boolean {
  if (!s.posts.length) return false;
  // A link (no text) to their newest post, so "Open latest post" still works.
  const link = latestPostLink(state, s);
  if (link) s.cloudLink = link;
  s.posts = [];
  s.forgot = 1;
  return true;
}

/** Delete the posts of every skipped seller. Returns how many sellers lost posts. */
export function forgetSkipped(state: State): number {
  let n = 0;
  for (const [id, c] of Object.entries(state.choices)) {
    const s = c.v === 'skip' ? state.sellers[id] : undefined;
    if (s && forgetPosts(state, s)) n++;
  }
  return n;
}
