// Backup text (copy / save as file) and restore. Restored data is untrusted: everything is coerced.
import { ADDED_ID, putAdded } from './added';
import { cloudPushAll, markListChanged, mergeRemote } from './cloud';
import { forgetSkipped } from './forget';
import { mergeRanges } from './importer';
import { latestPostLink, sellerHandle } from './links';
import { getState, saveNow, update } from './store';
import { cleanTag, MAX_TAGS, type Group, type Seller } from './types';
import { cleanCounts, isUsername, num, obj, plural, safeLink, str } from './util';

export function makeBackup() {
  const state = getState();
  const sellers: Record<string, unknown> = {};
  for (const s of Object.values(state.sellers)) {
    sellers[s.id] = { name: s.name, groups: s.groups, total: s.total, first: s.first, last: s.last, contacts: s.contacts,
      link: latestPostLink(state, s) || '', handle: (s.added ? s.handle : sellerHandle(state, s)) || '', ...(s.deleted ? { deleted: 1 } : {}),
      ...(s.added ? { added: s.added, where: s.where || '' } : {}) };
  }
  return { app: 'seller-swipe', v: 1, at: Date.now(), groups: state.groups, sellers, choices: state.choices, notes: state.notes, tags: state.tags };
}

export function backupFileName() {
  return `seller-swipe-backup-${new Date().toISOString().slice(0, 10)}.json`;
}

/** Returns a message for the user. Throws if the text isn't a Seller Swipe backup. */
export function restoreBackup(text: string): string {
  let b: Record<string, unknown>;
  try { b = obj(JSON.parse(text)); } catch { b = {}; }
  if (b.app !== 'seller-swipe') throw new Error("That doesn't look like a Seller Swipe backup.");

  let added = 0, merged = 0;
  update(state => {
    for (const [gid, raw] of Object.entries(obj(b.groups))) {
      const g = obj(raw);
      const ranges = (Array.isArray(g.ranges) ? g.ranges : [])
        .filter((r): r is [number, number] => Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1]))
        .map(r => [r[0], r[1]] as [number, number]);
      const clean: Group = {
        id: gid, name: str(g.name, 300) || 'Unnamed group', type: str(g.type, 40), ranges: mergeRanges(ranges),
        first: num(g.first), last: num(g.last), posts: num(g.posts), loadedAt: num(g.loadedAt),
        username: isUsername(str(g.username, 40)) ? str(g.username, 40) : undefined,
      };
      const mine = state.groups[gid];
      if (!mine) state.groups[gid] = clean;
      else {
        mine.ranges = mergeRanges(mine.ranges.concat(clean.ranges));
        mine.posts = Math.max(mine.posts, clean.posts);
        mine.first = Math.min(mine.first || Infinity, clean.first || Infinity) || 0;
        mine.last = Math.max(mine.last || 0, clean.last);
        if (!mine.username && clean.username) mine.username = clean.username;
      }
    }
    for (const [id, raw] of Object.entries(obj(b.sellers))) {
      const s = obj(raw);
      const groups = cleanCounts(s.groups);
      const link = safeLink(s.link);
      const handle = isUsername(str(s.handle, 40)) ? str(s.handle, 40) : undefined;
      const mine: Seller | undefined = state.sellers[id];
      if (num(s.added) > 0) {
        // A seller you added by hand: restore unless removed (or edited) more recently here.
        const at = num(s.added);
        if (!ADDED_ID.test(id) || (mine && !mine.added) || at <= Math.max(mine?.added || 0, state.removed[id] || 0)) continue;
        if (!mine) added++;
        putAdded(state, { id, at, name: str(s.name, 200) || 'Added seller', handle, link: link || undefined,
          where: str(s.where, 120), gid: Object.keys(groups).find(g => /^\d+$/.test(g)) });
        continue;
      }
      if (!mine) {
        added++;
        state.sellers[id] = {
          id, name: str(s.name, 200) || 'Unknown seller', groups, posts: [], total: num(s.total),
          first: num(s.first), last: num(s.last),
          contacts: (Array.isArray(s.contacts) ? s.contacts : []).filter((c): c is string => typeof c === 'string').slice(0, 6).map(c => c.slice(0, 60)),
          cloudLink: link, handle, ...(s.deleted ? { deleted: 1 as const } : {}),
        };
      } else {
        for (const [gid, n] of Object.entries(groups)) if (mine.groups[gid] == null) { mine.groups[gid] = n; mine.total += n; }
        if (!mine.cloudLink && link) mine.cloudLink = link;
        if (!mine.handle && handle) mine.handle = handle;
        if (s.deleted) mine.deleted = 1;
      }
    }
    for (const [id, raw] of Object.entries(obj(b.tags))) {
      const ts = obj(raw), at = num(ts.at);
      if (!at || (state.tags[id]?.at || 0) >= at || id.length > 200) continue;
      const t = (Array.isArray(ts.t) ? ts.t : []).filter((x): x is string => typeof x === 'string').map(cleanTag).filter(Boolean);
      state.tags[id] = { t: [...new Set(t)].slice(0, MAX_TAGS).sort(), at };
    }
    const choices = obj(b.choices), notes = obj(b.notes);
    const ids = new Set([...Object.keys(choices), ...Object.keys(notes)]);
    ids.forEach(id => {
      const c = obj(choices[id]), n = obj(notes[id]);
      mergeRemote(state, { id, v: c.v, ca: c.at, n: n.t, na: n.at });
    });
    merged = ids.size;
    forgetSkipped(state);
  });
  saveNow();
  cloudPushAll();
  markListChanged();
  return `Restored: ${plural(added, 'new seller')}, ${merged} saved choices and notes merged.`;
}
