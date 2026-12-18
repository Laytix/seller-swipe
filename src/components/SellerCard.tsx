import { Button, Textarea } from '@telegram-apps/telegram-ui';
import { useState } from 'react';
import { forwardRef } from 'react';
import { TEXT_LIMIT } from '../lib/importer';
import { latestPostLink, postLink, profileTarget } from '../lib/links';
import { photoKey, photoUrl } from '../lib/photos';
import { addTag, allTags, removeAdded, removeTag, setNote } from '../lib/actions';
import { deletedInfo, isDeleted } from '../lib/deleted';
import { askConfirm, isDark, openLink } from '../lib/telegram';
import { CHOICES, cleanTag, isPublicGroup, MAX_TAGS, type ChoiceValue, type Post, type Seller, type State } from '../lib/types';
import { TelegramPost } from './TelegramPost';
import { fmtDate, initials, isUsername, plural } from '../lib/util';

export function SellerAvatar({ seller, size = 48 }: { seller: Seller; size?: number }) {
  let h = 0;
  for (const c of seller.id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return (
    <div className="avatar" style={{ width: size, height: size, fontSize: size * 0.36, background: `hsl(${h} 50% 52%)` }} aria-hidden>
      {initials(seller.name)}
    </div>
  );
}

function PostView({ state, post }: { state: State; post: Post }) {
  const g = state.groups[post.g];
  const url = photoUrl(photoKey(post.g, post.m));
  const link = postLink(state, post.g, post.m);
  return (
    <div className="post">
      <div className="post-meta">
        <span>{fmtDate(post.t)} · {g ? g.name : 'Unknown group'}</span>
        {link && <button className="linkish" onClick={() => openLink(link)}>View post</button>}
      </div>
      {url ? <img src={url} alt="" loading="lazy" />
        : post.media ? <div className="media-note">{post.ph ? 'Photo not shown here. Load the export folder to see it.' : 'Had a photo or file, which isn’t in your export. Tap View post to see it.'}</div>
        : null}
      {post.x && <div className="post-text">{post.x}{post.x.length >= TEXT_LIMIT ? '…' : ''}</div>}
    </div>
  );
}

function Contact({ value }: { value: string }) {
  if (value.startsWith('@')) {
    const handle = value.slice(1);
    return isUsername(handle)
      ? <button className="linkish" onClick={() => openLink(`https://t.me/${handle}`)}>{value}</button>
      : <span>{value}</span>;
  }
  return <a href={`tel:${value.replace(/[^\d+]/g, '')}`}>{value}</a>;
}

/** The seller's tags (tap to remove), the most used other tags (tap to add), and a field for new ones. */
function Tags({ state, seller }: { state: State; seller: Seller }) {
  const [text, setText] = useState('');
  const mine = state.tags[seller.id]?.t ?? [];
  const suggestions = allTags(state).map(x => x.tag).filter(t => !mine.includes(t));
  const typed = cleanTag(text);
  const shown = (typed ? suggestions.filter(t => t.includes(typed)) : suggestions).slice(0, 10);
  const add = (t: string) => { if (cleanTag(t) && mine.length < MAX_TAGS) addTag(state, seller.id, t); setText(''); };
  return (
    <div className="tags">
      <div className="tags-head">Tags</div>
      <div className="chips">
        {mine.map(t => (
          <button key={t} type="button" className="tag on" aria-label={`Remove tag ${t}`} onClick={() => removeTag(state, seller.id, t)}>{t} ✕</button>
        ))}
        {shown.map(t => (
          <button key={t} type="button" className="tag" aria-label={`Add tag ${t}`} onClick={() => add(t)}>+ {t}</button>
        ))}
        <input
          className="tag-input"
          placeholder={mine.length || suggestions.length ? 'New tag' : 'Add a tag, e.g. phones'}
          value={text}
          maxLength={40}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(text); } }}
          onBlur={() => { if (typed) add(text); }}
        />
      </div>
    </div>
  );
}

interface Props {
  state: State;
  seller: Seller;
  onChoose: (v: ChoiceValue) => void;
  /** Open another seller's sheet (for "probably the same person" links). */
  onOpenSeller?: (id: string) => void;
  /** Sellers you added by hand: open the edit form. */
  onEdit?: () => void;
}

/** Deleted accounts: what's left of them. Any account: other accounts that share its phone number or @username. */
function AccountNotes({ state, seller, onOpenSeller }: { state: State; seller: Seller; onOpenSeller?: (id: string) => void }) {
  const gone = isDeleted(seller);
  const same = (deletedInfo(state).sameAs.get(seller.id) || []).map(id => state.sellers[id]).filter(Boolean);
  if (!gone && !same.length) return null;
  const name = (o: Seller) => isDeleted(o) && /^deleted account$/i.test(o.name) ? 'a deleted account' : o.name;
  return (
    <div className={`account-note${gone ? ' gone' : ''}`}>
      {gone && (
        <p>
          <b>Deleted account.</b>{' '}
          {seller.contacts.length || seller.handle
            ? 'They can\u2019t be messaged on Telegram any more, but they left contacts in their posts (above). A phone number may still work on WhatsApp or by call.'
            : 'They left no phone number or username in their posts, so there\u2019s no way to reach them.'}
        </p>
      )}
      {same.length > 0 && (
        <p>
          {gone ? 'Probably the same person, on a live account: ' : 'Shares a phone number or username with '}
          {same.slice(0, 4).map((o, i) => (
            <span key={o.id}>
              {i > 0 && ', '}
              {onOpenSeller
                ? <button className="linkish" onClick={() => onOpenSeller(o.id)}>{name(o)}</button>
                : name(o)}
              {!gone && isDeleted(o) && name(o) !== 'a deleted account' ? ' (deleted)' : ''}
            </span>
          ))}
          {same.length > 4 ? ` and ${same.length - 4} more` : ''}
          {gone ? '.' : '. Possibly their old account.'}
        </p>
      )}
    </div>
  );
}

export const SellerCard = forwardRef<HTMLElement, Props>(function SellerCard({ state, seller: s, onChoose, onOpenSeller, onEdit }, ref) {
  const groups = Object.keys(s.groups).map(id => state.groups[id]).filter(Boolean);
  const note = state.notes[s.id]?.t ?? '';
  const choice = state.choices[s.id]?.v;
  const profile = profileTarget(state, s);
  const postUrl = latestPostLink(state, s);
  // Newest post in a public group whose @username we know: Telegram can show it with their profile photo.
  const embedPost = s.posts.find(p => state.groups[p.g]?.username);
  const embedGroup = embedPost ? state.groups[embedPost.g] : undefined;
  const publicWithoutName = !embedPost && groups.some(g => isPublicGroup(g) && !g.username);
  const meta = s.added ? ['Added by you', s.where ? 'found in ' + s.where : ''].filter(Boolean).join(' · ') : [
    s.total ? plural(s.total, 'post') : '',
    groups.length ? plural(groups.length, 'group') : '',
    s.last ? 'last ' + fmtDate(s.last) : '',
  ].filter(Boolean).join(' · ');

  return (
    <article className="card" ref={ref}>
      <div className="stamp stamp-keep">Keep</div>
      <div className="stamp stamp-skip">Skip</div>

      <header className="card-head">
        <SellerAvatar seller={s} />
        <div className="who">
          <h2>{s.name}</h2>
          <div className="meta">{meta || 'Synced from your other device'}</div>
        </div>
        {isDeleted(s) && <span className="pill pill-gone">Deleted</span>}
        {choice && <span className={`pill pill-${choice}`}>{CHOICES[choice]}</span>}
      </header>

      {groups.length > 0 && (
        <div className="chips">
          {groups.map(g => <span className="chip" key={g.id}>{g.name} · {s.groups[g.id]}</span>)}
        </div>
      )}

      {s.contacts.length > 0 && (
        <div className="contacts">
          Contacts in posts:{' '}
          {s.contacts.map((c, i) => <span key={c}>{i > 0 && ', '}<Contact value={c} /></span>)}
        </div>
      )}

      <AccountNotes state={state} seller={s} onOpenSeller={onOpenSeller} />

      <div className="open-row">
        {profile && <Button mode="filled" size="m" onClick={() => openLink(profile.url)}>{profile.label}</Button>}
        {postUrl && <Button mode="bezeled" size="m" onClick={() => openLink(postUrl)}>{s.added && !s.posts.length ? 'Open their message' : 'Open latest post'}</Button>}
      </div>
      <p className="open-hint">
        {s.added && profile ? 'Opens their profile in Telegram.'
          : s.added && postUrl ? 'Opens the message you linked. Tap their avatar there to see the profile.'
          : profile ? profile.hint
          : postUrl ? 'Opens their latest post in Telegram. Tap their avatar there to see the profile.'
          : 'Basic groups have no message links. Find them in the group to see the profile.'}
      </p>

      {embedPost && embedGroup?.username && (
        <div className="embed-wrap">
          <div className="embed-label">As shown in Telegram, with their profile photo</div>
          <TelegramPost username={embedGroup.username} messageId={embedPost.m} dark={isDark()} />
        </div>
      )}
      {publicWithoutName && (
        <p className="hint">This group is public. Add its @username on the Load tab to see sellers' profile photos here.</p>
      )}

      <div className="posts">
        {s.posts.length
          ? s.posts.map(p => <PostView key={`${p.g}:${p.m}`} state={state} post={p} />)
          : s.added
            ? <p className="hint">You added them by hand, so there are no posts here. If an export of their group includes them later, their posts appear here and your choice, note and tags stay.</p>
          : s.forgot
            ? <p className="hint">Their posts were deleted from this device when you skipped them. Use Open latest post to see what they post now, or load a newer export of their group.</p>
            : <p className="hint">No posts on this device. Load the group export here to see them.</p>}
      </div>

      <Textarea
        className="note"
        header="Note"
        placeholder="e.g. fair prices, replies fast"
        value={note}
        rows={2}
        onChange={e => setNote(s.id, e.target.value)}
      />

      <Tags state={state} seller={s} />

      {s.added && (
        <div className="added-row">
          {onEdit && <button className="linkish" onClick={onEdit}>Edit</button>}
          <button className="linkish danger" onClick={async () => { if (await askConfirm(`Remove ${s.name}? Their choice, note and tags go too.`)) removeAdded(s.id); }}>Remove</button>
        </div>
      )}

      <div className="choices">
        {(['skip', 'maybe', 'keep'] as const).map(v => (
          <button key={v} type="button" className={`choice ${v}${choice === v ? ' current' : ''}`} onClick={() => onChoose(v)}>
            {v === 'skip' ? '✕ Skip' : v === 'maybe' ? '? Maybe' : '✓ Keep'}
          </button>
        ))}
      </div>
    </article>
  );
});
