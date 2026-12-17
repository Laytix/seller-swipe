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
 * Fastest way to their profile:
 * - Browser: tg://user?id=… opens the profile in Telegram Desktop (if Telegram has seen them, e.g. in a shared group).
 * - Mini App: only t.me links are allowed, and those need a username, so use their own @handle when we found one.
 */
export function profileTarget(state: State, s: Seller | undefined): ProfileTarget | null {
  if (!s) return null;
  const uid = /^user(\d+)$/.exec(s.id);
  if (!IN_TG && uid) {
    return {
      url: `tg://user?id=${uid[1]}`,
      label: 'Open profile',
      hint: "Opens their profile in the Telegram app. If Telegram says it can't find them, use Open latest post and tap their avatar.",
    };
  }
  const handle = sellerHandle(state, s);
  if (handle) {
    return {
      url: `https://t.me/${handle}`,
      label: `Open @${handle}`,
      hint: `@${handle} is the username they give in their posts, so it's very likely theirs. Check the name matches.`,
    };
  }
  return null;
}

/** Best single link for the O key and for syncing: profile if we have one, else their latest post. */
export function sellerLink(state: State, s: Seller | undefined): string | null {
  return profileTarget(state, s)?.url ?? latestPostLink(state, s);
}

