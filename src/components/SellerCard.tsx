import { Button, Textarea } from '@telegram-apps/telegram-ui';
import { forwardRef } from 'react';
import { TEXT_LIMIT } from '../lib/importer';
import { latestPostLink, postLink, profileTarget } from '../lib/links';
import { photoKey, photoUrl } from '../lib/photos';
import { setNote } from '../lib/actions';
import { isDark, openLink } from '../lib/telegram';
import { CHOICES, isPublicGroup, type ChoiceValue, type Post, type Seller, type State } from '../lib/types';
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

interface Props {
  state: State;
  seller: Seller;
  onChoose: (v: ChoiceValue) => void;
}

export const SellerCard = forwardRef<HTMLElement, Props>(function SellerCard({ state, seller: s, onChoose }, ref) {
  const groups = Object.keys(s.groups).map(id => state.groups[id]).filter(Boolean);
  const note = state.notes[s.id]?.t ?? '';
  const choice = state.choices[s.id]?.v;
  const profile = profileTarget(state, s);
  const postUrl = latestPostLink(state, s);
  // Newest post in a public group whose @username we know: Telegram can show it with their profile photo.
  const embedPost = s.posts.find(p => state.groups[p.g]?.username);
  const embedGroup = embedPost ? state.groups[embedPost.g] : undefined;
  const publicWithoutName = !embedPost && groups.some(g => isPublicGroup(g) && !g.username);
  const meta = [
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

      <div className="open-row">
        {profile && <Button mode="filled" size="m" onClick={() => openLink(profile.url)}>{profile.label}</Button>}
        {postUrl && <Button mode="bezeled" size="m" onClick={() => openLink(postUrl)}>Open latest post</Button>}
      </div>
      <p className="open-hint">
        {profile ? profile.hint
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
