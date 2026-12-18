// Skipped sellers don't keep their posts' text on this device: only what's needed to remember
// that they're skipped (name, ID, groups, counts, contacts) and a link to their newest post.
// Runs on Skip, at startup, after sync or a restore, and when exports are loaded.
import { latestPostLink } from './links';
import type { Seller, State } from './types';

export const isSkipped = (state: State, id: string) => state.choices[id]?.v === 'skip';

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
