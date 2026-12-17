'use strict';
/*
 * Seller Swipe — sort the sellers in Telegram groups, one card at a time.
 *
 * Input: Telegram Desktop "Export chat history" JSON (result.json), optionally with its folder for photos.
 * Everything is read and stored in the browser (localStorage). Nothing is uploaded.
 * Inside Telegram it also behaves as a Mini App: Telegram theme, haptics, back button,
 * and choices + notes synced across devices through Telegram CloudStorage.
 */

// ===================================================================
// Telegram Mini App bridge
// ===================================================================
const tg = window.Telegram && window.Telegram.WebApp;
const IN_TG = !!(tg && tg.initData);
function tgAtLeast(v) { return IN_TG && typeof tg.isVersionAtLeast === 'function' && tg.isVersionAtLeast(v); }
const CLOUD = tgAtLeast('6.9') && tg.CloudStorage ? tg.CloudStorage : null;

if (IN_TG) {
  document.documentElement.classList.add('in-tg');
  tg.ready();
  tg.expand();
  if (tgAtLeast('7.7')) tg.disableVerticalSwipes(); // so swiping cards doesn't close the app
}

function haptic(style) {
  if (!tgAtLeast('6.1')) return;
  try { tg.HapticFeedback.impactOccurred(style || 'light'); } catch (_) { /* ignore */ }
}

function openLink(url) {
  if (!url || !/^(https:|tg:|tel:)/.test(url)) return;
  if (IN_TG && url.startsWith('https://t.me/')) tg.openTelegramLink(url);
  else if (IN_TG) tg.openLink(url);
  else if (url.startsWith('tg:')) location.href = url;
  else window.open(url, '_blank', 'noopener');
}

function askConfirm(msg) {
  return new Promise(resolve => {
    if (tgAtLeast('6.2')) tg.showConfirm(msg, ok => resolve(!!ok));
    else resolve(window.confirm(msg));
  });
}

// ===================================================================
// State + storage
// ===================================================================
const STORE_KEY = 'sellerSwipe.v1';
const KEEP_POSTS = 6;     // posts kept per seller (newest first)
const MAX_TEXT = 700;     // characters kept per post
const CHOICES = { keep: 'Keep', maybe: 'Maybe', skip: 'Skip' };

/*
 * state = {
 *   v: 1,
 *   groups:  { [groupId]: { id, name, type, ranges: [[minMsgId, maxMsgId]], first, last, posts, loadedAt } },
 *   sellers: { [fromId]:  { id, name, groups: {groupId: postCount}, posts: [{g, m, t, x, media, ph}],
 *                           total, first, last, contacts: [], cloudLink } },
 *   choices: { [fromId]: { v: 'keep'|'maybe'|'skip', at } },
 *   notes:   { [fromId]: { t, at } },
 *   prefs:   { sort, group }
 * }
 */
function emptyState() { return { v: 1, groups: {}, sellers: {}, choices: {}, notes: {}, prefs: { sort: 'active', group: 'all' } }; }

function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.v === 1) {
      const base = emptyState();
      return Object.assign(base, s, { prefs: Object.assign(base.prefs, s.prefs) });
    }
  } catch (_) { /* fall through */ }
  return emptyState();
}

let state = loadState();
let saveTimer = null;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 150); }
function saveNow() {
  clearTimeout(saveTimer);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (_) { toast('Browser storage is full. Copy a backup, then forget old groups on the Load tab.', 7000); }
}
window.addEventListener('pagehide', saveNow);

// In-memory only: photo files from a loaded export folder, keyed "groupId:msgId".
const photoFiles = new Map();
const photoUrls = new Map();
function photoUrl(key) {
  if (photoUrls.has(key)) return photoUrls.get(key);
  const f = photoFiles.get(key);
  if (!f) return null;
  const url = URL.createObjectURL(f);
  photoUrls.set(key, url);
  return url;
}

// ===================================================================
// Small helpers
// ===================================================================
const $ = sel => document.querySelector(sel);
const $$ = sel => Array.from(document.querySelectorAll(sel));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const choiceOf = id => (state.choices[id] ? state.choices[id].v : null);

// Data from a pasted backup or from cloud sync is not trusted: coerce types and allow only Telegram links.
const num = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v, max) => (typeof v === 'string' ? v : '').slice(0, max || 5000);
const safeLink = l => (typeof l === 'string' &&
  (/^https:\/\/t\.me\/[A-Za-z0-9_/+-]+$/.test(l) || /^tg:\/\/user\?id=\d+$/.test(l)) ? l : '');
const cleanCounts = o => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {})
  .map(([k, v]) => [String(k), num(v)]));

function fmtDate(t, withYear) {
  if (!t) return '?';
  const d = new Date(t * 1000);
  const opts = { day: 'numeric', month: 'short' };
  if (withYear || d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

function hue(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 50% 52%)`;
}

let toastTimer = null;
function toast(msg, ms) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms || 2600);
}

// ===================================================================
// Reading Telegram exports
// ===================================================================
function flattenText(text) {
  if (typeof text === 'string') return text;
  if (Array.isArray(text)) return text.map(p => (typeof p === 'string' ? p : (p && p.text) || '')).join('');
  return '';
}

function contactsFrom(m) {
  const ents = Array.isArray(m.text_entities) ? m.text_entities
    : Array.isArray(m.text) ? m.text.filter(p => p && typeof p === 'object') : [];
  const out = [];
  for (const e of ents) {
    if (!e || typeof e.text !== 'string') continue;
    if (e.type === 'mention' || e.type === 'phone') out.push(e.text.trim());
  }
  return out;
}

const usable = p => typeof p === 'string' && p && !p.startsWith('(');

// A single-chat export has `messages`; a whole-account export has `chats.list`.
function chatsIn(json) {
  if (json && Array.isArray(json.messages)) return [json];
  if (json && json.chats && Array.isArray(json.chats.list)) {
    return json.chats.list.filter(c => Array.isArray(c.messages) && /group|channel/.test(c.type || ''));
  }
  return null;
}

function inRanges(ranges, id) { return ranges.some(([a, b]) => id >= a && id <= b); }
function mergeRanges(ranges) {
  const sorted = ranges.slice().sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

function trimPosts(s) {
  s.posts.sort((a, b) => b.t - a.t);
  if (s.posts.length > KEEP_POSTS) s.posts.length = KEEP_POSTS;
}

/** Merge one exported chat into state. `findPhoto(relPath)` returns a File or null. */
function importChat(chat, findPhoto, stats) {
  const gid = String(chat.id).replace(/^-100/, '');
  const g = state.groups[gid] || (state.groups[gid] = { id: gid, name: '', type: '', ranges: [], first: 0, last: 0, posts: 0 });
  g.name = chat.name || g.name || 'Unnamed group';
  g.type = chat.type || g.type;

  let minId = Infinity, maxId = -Infinity;
  const touched = new Set();

  for (const m of chat.messages) {
    if (!m || m.type !== 'message' || !m.from_id) continue;
    const mid = Number(m.id);
    if (!Number.isFinite(mid)) continue;
    if (mid < minId) minId = mid;
    if (mid > maxId) maxId = mid;

    const t = m.date_unixtime ? Number(m.date_unixtime) : Math.floor(Date.parse(m.date) / 1000) || 0;
    if (t) {
      g.first = g.first ? Math.min(g.first, t) : t;
      g.last = Math.max(g.last || 0, t);
    }

    const text = flattenText(m.text).trim();
    const hasMedia = !!(m.photo || m.thumbnail || m.file);
    if (m.media_type === 'sticker' || (!text && !hasMedia)) continue;

    const key = gid + ':' + mid;
    const photoRel = usable(m.photo) ? m.photo : usable(m.thumbnail) ? m.thumbnail : '';
    if (photoRel && findPhoto) {
      const f = findPhoto(photoRel);
      if (f) photoFiles.set(key, f);
    }

    const sid = String(m.from_id);
    let s = state.sellers[sid];
    if (!s) {
      s = state.sellers[sid] = { id: sid, name: m.from || 'Deleted account', groups: {}, posts: [], total: 0, first: t, last: 0, contacts: [] };
      stats.newSellers++;
    }

    // Count each message once, even when exports overlap.
    if (!inRanges(g.ranges, mid)) {
      s.total++;
      s.groups[gid] = (s.groups[gid] || 0) + 1;
      g.posts++;
      stats.newPosts++;
    } else if (s.groups[gid] == null) {
      s.groups[gid] = 0;
    }

    if (t >= (s.last || 0)) { s.last = t; if (m.from) s.name = m.from; }
    if (t && (!s.first || t < s.first)) s.first = t;

    if (!s.posts.some(p => p.g === gid && p.m === mid)) {
      s.posts.push({ g: gid, m: mid, t, x: text.slice(0, MAX_TEXT), media: hasMedia ? 1 : 0, ph: photoRel });
      if (s.posts.length > KEEP_POSTS * 3) trimPosts(s);
    }
    for (const c of contactsFrom(m)) {
      if (!s.contacts.includes(c) && s.contacts.length < 6) s.contacts.push(c);
    }
    touched.add(s);
  }

  touched.forEach(trimPosts);
  if (maxId >= minId) g.ranges = mergeRanges(g.ranges.concat([[minId, maxId]]));
  g.loadedAt = Date.now();
  stats.groups.push(g.name);
}

async function importFiles(entries) {
  // entries: [{ file, findPhoto }]
  const stats = { groups: [], newPosts: 0, newSellers: 0, errors: [] };
  const status = $('#loadStatus');
  status.hidden = false;
  for (const { file, findPhoto } of entries) {
    status.textContent = `Reading ${file.name}…`;
    try {
      const json = JSON.parse(await file.text());
      const chats = chatsIn(json);
      if (!chats) throw new Error('no messages found');
      chats.forEach(c => importChat(c, findPhoto, stats));
    } catch (e) {
      stats.errors.push(`${file.webkitRelativePath || file.name}: ${e.message}`);
    }
  }
  saveNow();

  const parts = [];
  if (stats.groups.length) {
    parts.push(`Loaded ${stats.groups.length === 1 ? stats.groups[0] : plural(stats.groups.length, 'group')}: ` +
      `${plural(stats.newPosts, 'new post')}, ${plural(stats.newSellers, 'new seller')}.`);
  }
  if (stats.errors.length) parts.push(`Couldn't read ${stats.errors.join('; ')}. Make sure the export format was JSON.`);
  status.textContent = parts.join(' ');
  if (stats.groups.length) cloudPushAll(); // newly named sellers may have synced choices without names/links
  if (stats.groups.length && queue().length) { toast(parts[0]); show('swipe'); }
  else render();
}

$('#pickJson').addEventListener('change', e => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (files.length) importFiles(files.map(file => ({ file, findPhoto: null })));
});

$('#pickFolder').addEventListener('change', e => {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (!files.length) return;
  const byPath = new Map(files.map(f => [f.webkitRelativePath || f.name, f]));
  const results = files.filter(f => f.name === 'result.json');
  if (!results.length) {
    toast("That folder has no result.json. Pick the folder Telegram made (ChatExport_…).", 5000);
    return;
  }
  importFiles(results.map(file => {
    const dir = (file.webkitRelativePath || file.name).slice(0, -'result.json'.length);
    return { file, findPhoto: rel => byPath.get(dir + rel) || null };
  }));
});

// ===================================================================
// Links back into Telegram
// ===================================================================
function postLink(gid, mid) {
  const g = state.groups[gid];
  if (!g) return null;
  // t.me/c/<id>/<msg> works for supergroups and channels you're a member of. Basic groups have no message links.
  if (/supergroup|channel/.test(g.type || '')) return `https://t.me/c/${gid}/${mid}`;
  return null;
}

function sellerLink(s) {
  if (!s) return null;
  for (const p of s.posts) {
    const l = postLink(p.g, p.m);
    if (l) return l;
  }
  if (s.cloudLink) return s.cloudLink;
  const uid = /^user(\d+)$/.exec(s.id);
  if (uid && !IN_TG) return `tg://user?id=${uid[1]}`; // works in Telegram Desktop if you've seen this person
  return null;
}

// ===================================================================
// Telegram CloudStorage sync (choices + notes only)
// ===================================================================
const cloudKey = id => 'c_' + String(id).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
const cloudDirty = new Set();
let cloudTimer = null;
let cloudFullWarned = false;

function cloudValue(id) {
  const c = state.choices[id], n = state.notes[id], s = state.sellers[id];
  if (!c && !(n && n.t)) return null;
  const rec = {
    id, v: c ? c.v : '', ca: c ? c.at : 0,
    n: n ? n.t : '', na: n ? n.at : 0,
    nm: s ? String(s.name).slice(0, 100) : '',
    l: s ? sellerLink(s) || '' : '',
  };
  let out = JSON.stringify(rec);
  while (out.length > 4000 && rec.n) { // CloudStorage values max out at 4096 characters
    rec.n = rec.n.slice(0, Math.floor(rec.n.length * 0.8));
    out = JSON.stringify(rec);
  }
  return out;
}

function cloudPush(id) {
  if (!CLOUD) return;
  cloudDirty.add(id);
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(cloudFlush, 800);
}

function cloudPushAll() {
  if (!CLOUD) return;
  new Set([...Object.keys(state.choices), ...Object.keys(state.notes)]).forEach(id => cloudPush(id));
}

function cloudFlush() {
  for (const id of cloudDirty) {
    const val = cloudValue(id);
    if (val == null) CLOUD.removeItem(cloudKey(id));
    else CLOUD.setItem(cloudKey(id), val, err => {
      if (err && !cloudFullWarned) {
        cloudFullWarned = true;
        toast("Telegram sync is full or unavailable. Your choices are still saved on this device.", 5000);
      }
    });
  }
  cloudDirty.clear();
}

function mergeRemote(r) {
  // Shared by cloud sync and backup restore. Returns true when the local copy is newer (so it should be pushed).
  if (!r || typeof r.id !== 'string' || !r.id) return false;
  const id = r.id.slice(0, 200);
  const ca = num(r.ca), na = num(r.na), link = safeLink(r.l);
  let localNewer = false;
  const c = state.choices[id];
  if (CHOICES[r.v] && (!c || c.at < ca)) state.choices[id] = { v: r.v, at: ca };
  else if (c && c.at > ca) localNewer = true;
  const n = state.notes[id];
  if (na && (!n || n.at < na)) state.notes[id] = { t: str(r.n), at: na };
  else if (n && n.at > na) localNewer = true;
  if (!state.sellers[id]) {
    state.sellers[id] = { id, name: str(r.nm, 200) || 'Unknown seller', groups: {}, posts: [], total: 0, first: 0, last: 0, contacts: [], cloudLink: link };
  } else if (link && !state.sellers[id].cloudLink) {
    state.sellers[id].cloudLink = link;
  }
  return localNewer;
}

function cloudPull() {
  if (!CLOUD) return;
  CLOUD.getKeys((err, keys) => {
    if (err || !Array.isArray(keys)) return;
    const ours = keys.filter(k => k.startsWith('c_'));
    const remoteIds = new Set();
    const chunks = [];
    for (let i = 0; i < ours.length; i += 100) chunks.push(ours.slice(i, i + 100));
    let pending = chunks.length;
    const finish = () => {
      // push anything this device has that the cloud doesn't
      new Set([...Object.keys(state.choices), ...Object.keys(state.notes)]).forEach(id => {
        if (!remoteIds.has(id)) cloudPush(id);
      });
      save();
      // A device with only synced choices (e.g. a phone) has nothing to swipe: show the list instead.
      if (view === 'load' && !Object.keys(state.groups).length && Object.keys(state.sellers).length) show('sellers');
      else render();
    };
    if (!pending) return finish();
    chunks.forEach(chunk => CLOUD.getItems(chunk, (e, values) => {
      if (!e && values) {
        for (const k of Object.keys(values)) {
          try {
            const r = JSON.parse(values[k]);
            if (!r || !r.id) continue;
            remoteIds.add(r.id);
            if (mergeRemote(r)) cloudPush(r.id);
          } catch (_) { /* skip bad value */ }
        }
      }
      if (--pending === 0) finish();
    }));
  });
}

// ===================================================================
// Decisions, notes, undo
// ===================================================================
const undoStack = [];
let pinned = null;   // seller to show first after an undo
let busy = false;

function queue() {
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

function decide(id, v, card) {
  if (busy || !CHOICES[v] || !state.sellers[id]) return;
  undoStack.push({ id, prev: state.choices[id] ? Object.assign({}, state.choices[id]) : null });
  if (undoStack.length > 50) undoStack.shift();
  state.choices[id] = { v, at: Date.now() };
  if (pinned === id) pinned = null;
  save();
  cloudPush(id);
  haptic(v === 'keep' ? 'medium' : 'light');

  if (card && card.closest('#swipeArea')) {
    busy = true;
    const dir = v === 'keep' ? 1 : v === 'skip' ? -1 : 0;
    card.style.transition = 'transform .22s ease-in, opacity .22s ease-in';
    card.style.transform = dir ? `translateX(${dir * 130}%) rotate(${dir * 14}deg)` : 'translateY(-40px) scale(.95)';
    card.style.opacity = '0';
    setTimeout(() => { busy = false; render(); window.scrollTo({ top: 0 }); }, 220);
  } else {
    closeSheet();
    render();
    toast(`${state.sellers[id].name} → ${CHOICES[v]}`);
  }
}

function undo() {
  const u = undoStack.pop();
  if (!u) return;
  if (u.prev) state.choices[u.id] = u.prev;
  else delete state.choices[u.id];
  pinned = u.prev ? null : u.id;
  save();
  cloudPush(u.id);
  haptic('light');
  render();
  toast('Undone');
}

let noteTimer = null;
document.addEventListener('input', e => {
  const ta = e.target.closest('textarea.note');
  if (ta) {
    const id = ta.closest('.card').dataset.id;
    state.notes[id] = { t: ta.value, at: Date.now() };
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { save(); cloudPush(id); }, 400);
  }
  if (e.target.id === 'search') renderSellers();
});

// ===================================================================
// Rendering
// ===================================================================
let view = 'swipe';
let listTab = 'keep';

function postHTML(p) {
  const g = state.groups[p.g];
  const key = p.g + ':' + p.m;
  const url = photoUrl(key);
  const link = postLink(p.g, p.m);
  let media = '';
  if (url) media = `<img src="${esc(url)}" alt="" loading="lazy">`;
  else if (p.media) media = `<div class="media-note">${p.ph ? 'Photo' : 'Media'} not shown here. ${p.ph ? 'Load the export folder to see it.' : ''}</div>`;
  return `<div class="post">
    <div class="post-meta"><span>${esc(fmtDate(p.t))} · ${esc(g ? g.name : 'Unknown group')}</span>
      ${link ? `<button data-act="link" data-url="${esc(link)}">View post</button>` : ''}</div>
    ${media}
    ${p.x ? `<div class="post-text">${esc(p.x)}${p.x.length >= MAX_TEXT ? '…' : ''}</div>` : ''}
  </div>`;
}

function contactHTML(c) {
  if (c.startsWith('@')) return `<button class="linkish" data-act="link" data-url="https://t.me/${esc(c.slice(1))}">${esc(c)}</button>`;
  return `<a href="tel:${esc(c.replace(/[^\d+]/g, ''))}">${esc(c)}</a>`;
}

function cardHTML(s) {
  const groups = Object.keys(s.groups).map(id => state.groups[id]).filter(Boolean);
  const note = state.notes[s.id] ? state.notes[s.id].t : '';
  const choice = choiceOf(s.id);
  const link = sellerLink(s);
  const metaBits = [];
  if (s.total) metaBits.push(plural(s.total, 'post'));
  if (groups.length) metaBits.push(plural(groups.length, 'group'));
  if (s.last) metaBits.push('last ' + fmtDate(s.last));
  return `<article class="card" data-id="${esc(s.id)}">
    <div class="stamp stamp-keep">Keep</div><div class="stamp stamp-skip">Skip</div>
    <header class="card-head">
      <div class="avatar" style="background:${hue(s.id)}">${esc(initials(s.name))}</div>
      <div class="who"><h2>${esc(s.name)}</h2><div class="meta">${esc(metaBits.join(' · ') || 'Synced from your other device')}</div></div>
      ${choice ? `<span class="pill pill-${choice}">${CHOICES[choice]}</span>` : ''}
    </header>
    ${groups.length ? `<div class="chips">${groups.map(g => `<span class="chip">${esc(g.name)} · ${esc(s.groups[g.id])}</span>`).join('')}</div>` : ''}
    ${s.contacts.length ? `<div class="contacts">Contacts in posts: ${s.contacts.map(contactHTML).join(', ')}</div>` : ''}
    <div class="posts">${s.posts.map(postHTML).join('') ||
      '<p class="hint">No posts on this device. Load the group export here to see them.</p>'}</div>
    <div class="row" style="margin-bottom:0">
      <button class="btn ghost" data-act="open" ${link ? '' : 'disabled'}>Open in Telegram</button>
    </div>
    <p class="open-hint">${link
      ? (link.startsWith('tg:') ? 'Opens their profile in Telegram Desktop.' : 'Opens their latest post. Tap their avatar there to see the profile.')
      : 'Basic groups have no message links. Find them in the group to see the profile.'}</p>
    <label class="note-label">Note
      <textarea class="note" rows="2" placeholder="e.g. fair prices, replies fast">${esc(note)}</textarea>
    </label>
    <div class="choices">
      <button class="btn choice skip${choice === 'skip' ? ' current' : ''}" data-act="choose" data-v="skip">✕ Skip</button>
      <button class="btn choice maybe${choice === 'maybe' ? ' current' : ''}" data-act="choose" data-v="maybe">? Maybe</button>
      <button class="btn choice keep${choice === 'keep' ? ' current' : ''}" data-act="choose" data-v="keep">✓ Keep</button>
    </div>
  </article>`;
}

function renderTabs() {
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  const n = queue().length;
  $('#queueBadge').textContent = n ? (n > 999 ? '999+' : n) : '';
}

function renderGroupFilter() {
  const sel = $('#groupFilter');
  const groups = Object.values(state.groups).sort((a, b) => a.name.localeCompare(b.name));
  if (state.prefs.group !== 'all' && !state.groups[state.prefs.group]) state.prefs.group = 'all';
  sel.innerHTML = `<option value="all">All groups</option>` +
    groups.map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join('');
  sel.value = state.prefs.group;
  $('#sortBy').value = state.prefs.sort;
}

function renderSwipe() {
  renderGroupFilter();
  $('#undoBtn').hidden = !undoStack.length;
  const area = $('#swipeArea');
  const q = queue();
  if (q.length) {
    area.innerHTML = `<p class="progress">${plural(q.length, 'seller')} to go</p>` + cardHTML(q[0]);
    return;
  }
  const withPosts = Object.values(state.sellers).filter(s => s.posts.length).length;
  if (!withPosts) {
    const synced = Object.keys(state.sellers).length;
    area.innerHTML = `<div class="empty"><h2>${synced ? 'Nothing to swipe here' : 'No sellers yet'}</h2>
      <p>${synced ? (synced === 1 ? 'Your saved seller is in Sellers. ' : `Your ${synced} saved sellers are in Sellers. `) : ''}Load a group export to start sorting its sellers.</p>
      <div class="row"><button class="btn" data-act="goto" data-view="load">Load a group</button>
      ${synced ? '<button class="btn ghost" data-act="goto" data-view="sellers">See your sellers</button>' : ''}</div></div>`;
    return;
  }
  const c = { keep: 0, maybe: 0 };
  Object.values(state.choices).forEach(x => { if (c[x.v] != null) c[x.v]++; });
  area.innerHTML = `<div class="empty"><h2>All caught up</h2>
    <p>${c.keep} kept · ${c.maybe} maybe${state.prefs.group !== 'all' ? ' in this group' : ''}. Load a newer export to see new sellers.</p>
    <div class="row"><button class="btn" data-act="goto" data-view="sellers">See your sellers</button>
    <button class="btn ghost" data-act="goto" data-view="load">Load more</button></div></div>`;
}

function haystack(s) {
  return [s.name, state.notes[s.id] ? state.notes[s.id].t : '', s.contacts.join(' '), ...s.posts.map(p => p.x)].join('\n').toLowerCase();
}

function renderSellers() {
  const all = Object.values(state.sellers);
  const counts = { keep: 0, maybe: 0, skip: 0, todo: 0 };
  all.forEach(s => { counts[choiceOf(s.id) || 'todo']++; });
  $$('#listTabs button').forEach(b => {
    b.classList.toggle('active', b.dataset.list === listTab);
    b.querySelector('.n').textContent = counts[b.dataset.list];
  });
  const q = $('#search').value.trim().toLowerCase();
  const rows = all
    .filter(s => (choiceOf(s.id) || 'todo') === listTab)
    .filter(s => !q || haystack(s).includes(q))
    .sort((a, b) => (b.last || 0) - (a.last || 0));
  const shown = rows.slice(0, 300);
  $('#sellerList').innerHTML = rows.length
    ? shown.map(s => {
      const note = state.notes[s.id] ? state.notes[s.id].t : '';
      const groups = Object.keys(s.groups).length;
      const meta = [s.total ? plural(s.total, 'post') : '', groups ? plural(groups, 'group') : '', s.last ? 'last ' + fmtDate(s.last) : '']
        .filter(Boolean).join(' · ');
      return `<li><button class="row-btn" data-act="detail" data-id="${esc(s.id)}">
        <div class="avatar sm" style="background:${hue(s.id)}">${esc(initials(s.name))}</div>
        <div class="row-main"><div class="row-name">${esc(s.name)}</div>
        <div class="meta">${esc(meta)}</div>
        ${note ? `<div class="row-note">${esc(note)}</div>` : ''}</div></button></li>`;
    }).join('') + (rows.length > shown.length ? `<li class="empty-row">Showing 300 of ${rows.length}. Search to narrow it down.</li>` : '')
    : `<li class="empty-row">${q ? 'No matches.' : 'Nobody here yet.'}</li>`;
}

function renderLoad() {
  const groups = Object.values(state.groups).sort((a, b) => (b.last || 0) - (a.last || 0));
  const sellersIn = gid => Object.values(state.sellers).filter(s => s.groups[gid] != null).length;
  $('#groupList').innerHTML = groups.length
    ? groups.map(g => `<li class="group-item"><div>
        <b>${esc(g.name)}</b>
        <div class="meta">${esc(plural(g.posts, 'post'))} · ${esc(plural(sellersIn(g.id), 'seller'))} ·${esc(fmtDate(g.first))} – ${esc(fmtDate(g.last))}</div>
        <div class="hint">Next export: set From to ${esc(fmtDate(g.last, true))}</div>
      </div><button class="btn small ghost danger" data-act="forget" data-id="${esc(g.id)}">Forget</button></li>`).join('')
    : `<li class="empty-row">No groups loaded yet.</li>`;
  $('#folderBtn').hidden = !('webkitdirectory' in document.createElement('input'));
}

function renderBackup() {
  $('#cloudNote').hidden = !CLOUD;
  $('#downloadBtn').hidden = IN_TG;
}

function render() {
  renderTabs();
  if (view === 'swipe') renderSwipe();
  else if (view === 'sellers') renderSellers();
  else if (view === 'load') renderLoad();
  else if (view === 'backup') renderBackup();
  updateBackButton();
}

function show(v) {
  view = v;
  $$('.view').forEach(el => { el.hidden = el.id !== 'view-' + v; });
  render();
  window.scrollTo({ top: 0 });
}

// ---------- detail sheet ----------
function openSheet(id) {
  const s = state.sellers[id];
  if (!s) return;
  $('#sheetBody').innerHTML = cardHTML(s);
  $('#sheet').hidden = false;
  updateBackButton();
}
function closeSheet() {
  if ($('#sheet').hidden) return;
  $('#sheet').hidden = true;
  $('#sheetBody').innerHTML = '';
  if (view === 'sellers') renderSellers();
  updateBackButton();
}

function updateBackButton() {
  if (!tgAtLeast('6.1')) return;
  if (!$('#sheet').hidden || view !== 'swipe') tg.BackButton.show();
  else tg.BackButton.hide();
}
if (tgAtLeast('6.1')) tg.BackButton.onClick(() => { if (!$('#sheet').hidden) closeSheet(); else show('swipe'); });

// ===================================================================
// Groups, backup, restore
// ===================================================================
async function forgetGroup(gid) {
  const g = state.groups[gid];
  if (!g) return;
  if (!(await askConfirm(`Forget "${g.name}"? Its posts are removed from this device. Your choices and notes stay.`))) return;
  for (const s of Object.values(state.sellers)) {
    if (s.groups[gid] == null) continue;
    s.total = Math.max(0, s.total - (s.groups[gid] || 0));
    delete s.groups[gid];
    s.posts = s.posts.filter(p => p.g !== gid);
    if (!Object.keys(s.groups).length && !state.choices[s.id] && !state.notes[s.id]) delete state.sellers[s.id];
  }
  delete state.groups[gid];
  saveNow();
  render();
  toast(`Forgot ${g.name}`);
}

function makeBackup() {
  const sellers = {};
  for (const s of Object.values(state.sellers)) {
    sellers[s.id] = { name: s.name, groups: s.groups, total: s.total, first: s.first, last: s.last, contacts: s.contacts, link: sellerLink(s) || '' };
  }
  return { app: 'seller-swipe', v: 1, at: Date.now(), groups: state.groups, sellers, choices: state.choices, notes: state.notes };
}

async function copyBackup() {
  const text = JSON.stringify(makeBackup());
  const out = $('#backupOut');
  out.value = text;
  out.hidden = false;
  const info = $('#backupInfo');
  info.hidden = false;
  const kb = Math.max(1, Math.round(text.length / 1024));
  const longNote = text.length > 4000 ? ' Telegram splits messages over 4096 characters, so for a backup this size Save as file and send the file to yourself instead.' : '';
  try {
    await navigator.clipboard.writeText(text);
    info.textContent = `Copied (${kb} KB). Paste it into Saved Messages or a note.${longNote}`;
    toast('Backup copied');
  } catch (_) {
    out.focus();
    out.select();
    info.textContent = `Select the text above and copy it (${kb} KB).${longNote}`;
  }
}

function downloadBackup() {
  const blob = new Blob([JSON.stringify(makeBackup(), null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `seller-swipe-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function restoreBackup() {
  let b;
  try { b = JSON.parse($('#restoreIn').value); } catch (_) { b = null; }
  if (!b || b.app !== 'seller-swipe') { toast("That doesn't look like a Seller Swipe backup."); return; }

  const obj = o => (o && typeof o === 'object' ? o : {});
  for (const [gid, raw] of Object.entries(obj(b.groups))) {
    const g = obj(raw);
    const ranges = (Array.isArray(g.ranges) ? g.ranges : [])
      .filter(r => Array.isArray(r) && r.length === 2 && Number.isFinite(r[0]) && Number.isFinite(r[1]))
      .map(r => [r[0], r[1]]);
    const clean = { id: gid, name: str(g.name, 300) || 'Unnamed group', type: str(g.type, 40), ranges: mergeRanges(ranges),
      first: num(g.first), last: num(g.last), posts: num(g.posts), loadedAt: num(g.loadedAt) };
    const mine = state.groups[gid];
    if (!mine) state.groups[gid] = clean;
    else {
      mine.ranges = mergeRanges(mine.ranges.concat(clean.ranges));
      mine.posts = Math.max(mine.posts, clean.posts);
      mine.first = Math.min(mine.first || Infinity, clean.first || Infinity) || 0;
      mine.last = Math.max(mine.last || 0, clean.last);
    }
  }
  let added = 0;
  for (const [id, raw] of Object.entries(obj(b.sellers))) {
    const s = obj(raw);
    const groups = cleanCounts(s.groups);
    const link = safeLink(s.link);
    const mine = state.sellers[id];
    if (!mine) {
      added++;
      state.sellers[id] = { id, name: str(s.name, 200) || 'Unknown seller', groups, posts: [], total: num(s.total),
        first: num(s.first), last: num(s.last),
        contacts: (Array.isArray(s.contacts) ? s.contacts : []).filter(c => typeof c === 'string').slice(0, 6).map(c => c.slice(0, 60)),
        cloudLink: link };
    } else {
      for (const [gid, n] of Object.entries(groups)) if (mine.groups[gid] == null) { mine.groups[gid] = n; mine.total += n; }
      if (!mine.cloudLink && link) mine.cloudLink = link;
    }
  }
  const choices = obj(b.choices), notes = obj(b.notes);
  const ids = new Set([...Object.keys(choices), ...Object.keys(notes)]);
  ids.forEach(id => {
    const c = obj(choices[id]), n = obj(notes[id]);
    mergeRemote({ id, v: c.v, ca: c.at, n: n.t, na: n.at });
  });
  saveNow();
  cloudPushAll();
  $('#restoreIn').value = '';
  render();
  toast(`Restored: ${plural(added, 'new seller')}, ${ids.size} saved choices and notes merged.`, 4000);
}

async function eraseAll() {
  const extra = CLOUD ? ' This also removes the copy synced to your Telegram account.' : '';
  if (!(await askConfirm('Erase all sellers, choices, groups and notes on this device? This can\'t be undone.' + extra))) return;
  state = emptyState();
  localStorage.removeItem(STORE_KEY);
  photoFiles.clear();
  photoUrls.forEach(u => URL.revokeObjectURL(u));
  photoUrls.clear();
  undoStack.length = 0;
  if (CLOUD) CLOUD.getKeys((err, keys) => {
    if (!err && Array.isArray(keys)) {
      const ours = keys.filter(k => k.startsWith('c_'));
      if (ours.length) CLOUD.removeItems(ours);
    }
  });
  show('load');
  toast('Erased');
}

// ===================================================================
// Events
// ===================================================================
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const card = el.closest('.card');
  const id = card ? card.dataset.id : el.dataset.id;
  switch (el.dataset.act) {
    case 'goto': closeSheet(); show(el.dataset.view); break;
    case 'choose': decide(id, el.dataset.v, card); break;
    case 'open': openLink(sellerLink(state.sellers[id])); break;
    case 'link': openLink(el.dataset.url); break;
    case 'undo': undo(); break;
    case 'detail': openSheet(id); break;
    case 'close-sheet': closeSheet(); break;
    case 'list': listTab = el.dataset.list; renderSellers(); break;
    case 'pick-json': $('#pickJson').click(); break;
    case 'pick-folder': $('#pickFolder').click(); break;
    case 'forget': forgetGroup(el.dataset.id); break;
    case 'copy-backup': copyBackup(); break;
    case 'download-backup': downloadBackup(); break;
    case 'restore': restoreBackup(); break;
    case 'erase': eraseAll(); break;
  }
});

$('#groupFilter').addEventListener('change', e => { state.prefs.group = e.target.value; pinned = null; save(); render(); });
$('#sortBy').addEventListener('change', e => { state.prefs.sort = e.target.value; pinned = null; save(); render(); });

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#sheet').hidden) { closeSheet(); return; }
  if (e.target.closest && e.target.closest('input, textarea, select')) return;
  if (e.altKey || e.metaKey) return;
  if (view !== 'swipe' || !$('#sheet').hidden) return;
  if ((e.key === 'z' || e.key === 'Z') ) { undo(); return; }
  if (e.ctrlKey) return;
  const card = $('#swipeArea .card');
  if (!card) return;
  const id = card.dataset.id;
  const map = { ArrowLeft: 'skip', ArrowRight: 'keep', ArrowDown: 'maybe', ArrowUp: 'maybe' };
  if (map[e.key]) { e.preventDefault(); decide(id, map[e.key], card); }
  else if (e.key === 'o' || e.key === 'O') openLink(sellerLink(state.sellers[id]));
});

// ---------- drag to swipe (horizontal only; vertical stays native scroll) ----------
let drag = null;
$('#swipeArea').addEventListener('pointerdown', e => {
  const card = e.target.closest('.card');
  if (!card || busy || e.button > 0 || e.target.closest('button, textarea, a, input, select, img')) return;
  drag = { card, x: e.clientX, y: e.clientY, dx: 0, active: false, pid: e.pointerId };
});
window.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.pid) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.active) {
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      drag.active = true;
      drag.card.classList.add('dragging');
      try { drag.card.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      const sel = window.getSelection && window.getSelection();
      if (sel) sel.removeAllRanges();
    } else if (Math.abs(dy) > 12) { drag = null; return; }
    else return;
  }
  drag.dx = dx;
  drag.card.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
  drag.card.style.setProperty('--keep-o', Math.max(0, Math.min(1, dx / 110)));
  drag.card.style.setProperty('--skip-o', Math.max(0, Math.min(1, -dx / 110)));
});
function endDrag(e) {
  if (!drag || (e && e.pointerId !== drag.pid)) return;
  const d = drag;
  drag = null;
  if (!d.active) return;
  d.card.classList.remove('dragging');
  if (Math.abs(d.dx) > 110) decide(d.card.dataset.id, d.dx > 0 ? 'keep' : 'skip', d.card);
  else {
    d.card.style.transform = '';
    d.card.style.setProperty('--keep-o', 0);
    d.card.style.setProperty('--skip-o', 0);
  }
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);

// ===================================================================
// Start
// ===================================================================
show(Object.keys(state.sellers).length ? 'swipe' : 'load');
cloudPull();
