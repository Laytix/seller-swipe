// Links from the app back into Telegram.
import { IN_TG } from './telegram';
import type { Seller, State } from './types';

/** t.me/c/<id>/<msg> works for supergroups and channels you're a member of. Basic groups have no message links. */
export function postLink(state: State, gid: string, mid: number): string | null {
  const g = state.groups[gid];
  if (!g) return null;
  if (/supergroup|channel/.test(g.type || '')) return `https://t.me/c/${gid}/${mid}`;
  return null;
}

export function sellerLink(state: State, s: Seller | undefined): string | null {
  if (!s) return null;
  for (const p of s.posts) {
    const l = postLink(state, p.g, p.m);
    if (l) return l;
  }
  if (s.cloudLink) return s.cloudLink;
  const uid = /^user(\d+)$/.exec(s.id);
  if (uid && !IN_TG) return `tg://user?id=${uid[1]}`; // Telegram Desktop opens it if it has seen this person
  return null;
}
