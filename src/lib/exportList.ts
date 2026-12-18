// Export a list of sellers (usually your Keep list, as filtered on the Sellers tab)
// as readable text, as tab-separated rows for pasting into a spreadsheet, or as a CSV file.
import { deletedInfo, isDeleted } from './deleted';
import { latestPostLink, sellerHandle } from './links';
import { CHOICES, type Seller, type State } from './types';
import { fmtDate, plural } from './util';

const isPhone = (c: string) => !c.startsWith('@') && (c.match(/\d/g) || []).length >= 7;

interface Row {
  name: string;
  choice: string;
  tags: string;
  note: string;
  phones: string;
  username: string;     // their own, as far as we can tell
  mentioned: string;    // other @usernames in their posts
  link: string;         // profile if we know their username, else their latest post
  groups: string;
  posts: number;
  first: string;
  last: string;
  deleted: string;
  sameAs: string;
  latest: string;       // newest post text
  added: boolean;       // added by hand (not a column)
}

function rowOf(state: State, s: Seller, sameAs: Map<string, string[]>): Row {
  const handle = s.added ? s.handle ?? null : sellerHandle(state, s);
  const phones = s.contacts.filter(isPhone);
  const mentioned = s.contacts.filter(c => c.startsWith('@') && c.slice(1).toLowerCase() !== handle?.toLowerCase());
  const same = (sameAs.get(s.id) || []).map(id => state.sellers[id]).filter(Boolean)
    .map(o => isDeleted(o) && /^deleted account$/i.test(o.name) ? 'a deleted account' : o.name);
  return {
    name: s.name,
    choice: state.choices[s.id] ? CHOICES[state.choices[s.id].v] : 'To do',
    tags: (state.tags[s.id]?.t ?? []).join(', '),
    note: state.notes[s.id]?.t ?? '',
    phones: phones.join(', '),
    username: handle ? '@' + handle : '',
    mentioned: mentioned.join(', '),
    link: handle ? `https://t.me/${handle}` : latestPostLink(state, s) ?? '',
    groups: s.added && s.where ? s.where
      : Object.keys(s.groups).map(id => state.groups[id]?.name).filter(Boolean).join(', '),
    posts: s.total,
    first: s.first ? fmtDate(s.first, true) : '',
    last: s.last ? fmtDate(s.last, true) : '',
    deleted: isDeleted(s) ? 'yes' : '',
    added: !!s.added,
    sameAs: same.join(', '),
    latest: (s.posts[0]?.x ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
  };
}

const COLUMNS: [keyof Row, string][] = [
  ['name', 'Name'], ['choice', 'Choice'], ['tags', 'Tags'], ['note', 'Note'],
  ['phones', 'Phone numbers'], ['username', 'Their username'], ['mentioned', 'Other usernames in posts'],
  ['link', 'Telegram link'], ['groups', 'Groups'], ['posts', 'Posts'], ['first', 'First posted'], ['last', 'Last posted'],
  ['deleted', 'Deleted account'], ['sameAs', 'Probably same person as'], ['latest', 'Latest post'],
];

/**
 * A spreadsheet cell. Text from other people's posts could start with = + - @ and be run as a
 * formula when the file is opened, so such cells get a leading apostrophe, which spreadsheets read
 * as "this is text". Phone numbers get one too, so +234… and 080… aren't turned into numbers.
 */
function cell(v: string | number | boolean, col: keyof Row): string {
  let t = String(v);
  if (t && (col === 'phones' || /^[=+\-@\t\r]/.test(t))) t = "'" + t;
  return t;
}

export function toTsv(state: State, sellers: Seller[]): string {
  const { sameAs } = deletedInfo(state);
  // Tabs and line breaks would start a new cell or row; a cell with " is quoted the way spreadsheets expect.
  const clean = (t: string) => { t = t.replace(/[\t\r\n]+/g, ' '); return t.includes('"') ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = [COLUMNS.map(c => c[1]).join('\t')];
  for (const s of sellers) {
    const r = rowOf(state, s, sameAs);
    lines.push(COLUMNS.map(([k]) => clean(cell(r[k], k))).join('\t'));
  }
  return lines.join('\n');
}

export function toCsv(state: State, sellers: Seller[]): string {
  const { sameAs } = deletedInfo(state);
  const quote = (t: string) => /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  const lines = [COLUMNS.map(c => quote(c[1])).join(',')];
  for (const s of sellers) {
    const r = rowOf(state, s, sameAs);
    lines.push(COLUMNS.map(([k]) => quote(cell(r[k], k))).join(','));
  }
  // The byte-order mark tells Excel the file is UTF-8, so names with emoji or ₦ show properly.
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

/** A plain list to paste into Saved Messages or a note. */
export function toText(state: State, sellers: Seller[], title: string): string {
  const { sameAs } = deletedInfo(state);
  const out = [`${title}: ${plural(sellers.length, 'seller')}, exported ${fmtDate(Date.now() / 1000, true)}`, ''];
  sellers.forEach((s, i) => {
    const r = rowOf(state, s, sameAs);
    out.push(`${i + 1}. ${r.name}${r.deleted ? ' (deleted account)' : ''}`);
    if (r.tags) out.push(`Tags: ${r.tags}`);
    if (r.note) out.push(`Note: ${r.note}`);
    const reach = [r.phones && `Phone: ${r.phones}`, r.username && `Username: ${r.username}`].filter(Boolean).join(' · ');
    if (reach) out.push(reach);
    if (r.mentioned) out.push(`Also mentions: ${r.mentioned}`);
    if (r.link) out.push(r.link);
    if (r.sameAs) out.push(`Probably the same person as: ${r.sameAs}`);
    out.push(r.added ? `Added by hand${r.groups ? ', found in ' + r.groups : ''}`
      : `${r.groups}${r.groups ? ' · ' : ''}${plural(r.posts, 'post')}${r.last ? ' · last ' + r.last : ''}`);
    out.push('');
  });
  return out.join('\n').trimEnd() + '\n';
}

export function exportFileName(title: string): string {
  const d = new Date();
  const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `seller-swipe-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${ymd}.csv`;
}
