// Links from the app back into Telegram.
//
// Links are kept in their portable https://t.me/ form (that's what the Mini App may open,
// and what gets synced). In a normal browser, openLink() turns them into tg:// links so they
// open straight in the Telegram app instead of going through a t.me web page.
import { IN_TG } from './telegram';
import type { Seller, State } from './types';
import { isUsername } from './util';

/**
 * Link to one message. Public groups with a known @username get t.me/<username>/<msg> (works for anyone);
 * supergroups and channels get t.me/c/<id>/<msg> (works for members). Basic groups have no message links.
 */
export function postLink(state: State, gid: string, mid: number): string | null {
  const g = state.groups[gid];
  if (!g) return null;
  if (g.username && isUsername(g.username)) return `https://t.me/${g.username}/${mid}`;
  if (/supergroup|channel/.test(g.type || '')) return `https://t.me/c/${gid}/${mid}`;
  return null;
}

/** The seller's newest post that can be linked to. */
export function latestPostLink(state: State, s: Seller | undefined): string | null {
  if (!s) return null;
  // Synced sellers can hold older posts than the newest one, which then came as a link only.
  if (s.fromPile && s.cloudLink?.startsWith('https://t.me/') && s.posts.length && s.posts[0].t < s.last) return s.cloudLink;
  for (const p of s.posts) {
    const l = postLink(state, p.g, p.m);
    if (l) return l;
  }
  return s.cloudLink && s.cloudLink.startsWith('https://t.me/') ? s.cloudLink : null;
}

/** Their likely own @username, unless it's actually one of your groups. */
export function sellerHandle(state: State, s: Seller | undefined): string | null {
  const h = s?.handle;
  if (!h || !isUsername(h)) return null;
  const isGroup = Object.values(state.groups).some(g => g.username && g.username.toLowerCase() === h.toLowerCase());
  return isGroup ? null : h;
}

export interface ProfileTarget { url: string; label: string; hint: string }

/**
 * A direct way to their profile, which Telegram only offers by username: tg://resolve?domain=…&profile
 * in a browser, t.me/<username> in the Mini App. (Links by numeric user ID, tg://user?id=…, only work as
 * mentions inside Telegram messages, not from outside.) Without a username: open their latest post.
 */
export function profileTarget(state: State, s: Seller | undefined): ProfileTarget | null {
  const handle = sellerHandle(state, s ?? undefined);
  if (!handle) return null;
  return {
    url: `https://t.me/${handle}`,
    label: `Open @${handle}`,
    hint: `@${handle} is the username they give in their posts, so it's very likely theirs: check the name matches. ` +
      (IN_TG ? 'Their profile is one tap away from the chat.' : 'Opens their profile in Telegram.'),
  };
}

/** Best single link for the O key and for syncing: profile if we have one, else their latest post. */
export function sellerLink(state: State, s: Seller | undefined): string | null {
  return profileTarget(state, s)?.url ?? latestPostLink(state, s);
}

