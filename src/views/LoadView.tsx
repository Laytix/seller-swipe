import { Button, Cell, Input, List, Section } from '@telegram-apps/telegram-ui';
import { useRef, useState, type ChangeEvent } from 'react';
import { queue } from '../lib/actions';
import { cloudEnabled, cloudSync, getSyncStatus, linksOwed, markListChanged, pileSupported, pushMerged, sendList } from '../lib/cloud';
import { entriesFromFolder, forgetGroup, importFiles, sellersInGroup, setGroupUsername, summarize } from '../lib/importer';
import { getState } from '../lib/store';
import { askConfirm } from '../lib/telegram';
import { isPublicGroup, type Group, type State } from '../lib/types';
import { fmtDate, plural } from '../lib/util';
import { useToast } from '../toast';
import type { View } from '../App';

const folderPickerSupported = 'webkitdirectory' in document.createElement('input');

const ago = (t?: number) => {
  if (!t) return '';
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : fmtDate(Math.floor(t / 1000));
};

/** Mini App only: the seller list going to / coming from your other devices. */
function PhoneSync({ state }: { state: State }) {
  const toast = useToast();
  const st = getSyncStatus();
  const busy = st.phase !== 'idle' && st.phase !== 'error';
  const own = Object.values(state.groups).some(g => !g.fromPile);
  const sent = state.sync.sent;
  const lines: string[] = [];
  if (st.phase === 'checking') lines.push('Checking Telegram for changes…');
  if (st.phase === 'preparing') lines.push('Packing your sellers to fit Telegram\u2019s storage…');
  if (st.phase === 'sending') lines.push(`Sending to your other devices… ${st.done} of ${st.total}`);
  if (st.phase === 'receiving') lines.push(`Receiving the seller list… ${st.done} of ${st.total}`);
  if (st.phase === 'error' && st.message) lines.push(st.message);
  if (own && sent && state.sync.sentAt) {
    lines.push(`Sent ${plural(sent.sellers, 'seller')} ${ago(state.sync.sentAt)}. Sellers you've skipped are left out to save space.`);
    lines.push(sent.withPosts >= sent.toDecide
      ? `Everyone left to decide has their ${sent.postsEach === 1 ? 'newest post' : `${sent.postsEach} newest posts`} on your other devices.`
      : `Telegram's storage is full: the ${plural(sent.withPosts, 'most active seller')} left to decide have their newest post on your other devices. The other ${(sent.toDecide - sent.withPosts).toLocaleString('en')} are sent as space frees up: when you open the app here after deciding a batch.`);
  }
  if (own && !busy && (state.sync.pileDirty || linksOwed(state))) lines.push('You have changes that haven\u2019t been sent yet.');
  if (state.sync.receivedAt) lines.push(`Received ${plural(state.sync.received || 0, 'seller')} from your other device ${ago(state.sync.receivedAt)}.`);
  if (!lines.length) lines.push(own
    ? 'Your sellers are sent to your Telegram account automatically after you load a group.'
    : 'Load groups on your computer, in this Mini App in Telegram Desktop. They show up here to swipe.');
  const check = async () => {
    const got = await cloudSync();
    if (getSyncStatus().phase !== 'error') toast(got ? 'New seller list received' : 'Up to date');
  };
  return (
    <Section header="Phone sync" footer="Choices and notes sync both ways. Posts are sent text only, trimmed to fit the space Telegram gives each Mini App.">
      <div className="pad">
        {lines.map((l, i) => <p key={i} className={i === 0 && st.phase === 'error' ? 'status' : 'hint'}>{l}</p>)}
        {!pileSupported && <p className="hint">This Telegram app is too old to send the seller list. Update Telegram.</p>}
        <div className="row">
          {own && pileSupported && <Button size="s" disabled={busy} onClick={() => void sendList()}>Send now</Button>}
          <Button size="s" mode="bezeled" disabled={busy} onClick={() => void check()}>Check for updates</Button>
        </div>
      </div>
    </Section>
  );
}

/** Public groups: the @username lets cards show Telegram's own view of a post, with the seller's photo. */
function GroupUsername({ group }: { group: Group }) {
  const toast = useToast();
  const [value, setValue] = useState(group.username ? '@' + group.username : '');
  const save = () => {
    if (!setGroupUsername(group.id, value)) { toast("That isn't a valid username. It looks like @lagosgadgets or t.me/lagosgadgets."); return; }
    markListChanged();
    toast(value.trim() ? 'Saved. Cards from this group now show profile photos.' : 'Removed');
  };
  const changed = (group.username ? '@' + group.username : '') !== value.trim();
  return (
    <div className="group-username">
      <p className="hint">
        {group.username
          ? 'Public group: cards show sellers’ posts as Telegram does, with their profile photo.'
          : 'Public group. Add its @username (in Telegram: group info → link) to show sellers’ profile photos on their cards.'}
      </p>
      <div className="username-row">
        <Input placeholder="@groupname" value={value} onChange={e => setValue(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') save(); }} />
        <Button size="s" mode={changed ? 'filled' : 'bezeled'} disabled={!changed} onClick={save}>Save</Button>
      </div>
    </div>
  );
}

export function LoadView({ state, go, openAdd }: { state: State; go: (v: View) => void; openAdd: (editId?: string) => void }) {
  const toast = useToast();
  const jsonInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');

  const run = async (entries: Parameters<typeof importFiles>[0]) => {
    const stats = await importFiles(entries, setStatus);
    const { headline, full } = summarize(stats);
    setStatus(full);
    if (stats.groups.length) markListChanged(); // sends the new sellers to your other devices (Mini App)
    pushMerged(stats.merged);
    // Stay here when a file failed, so the error message stays visible.
    if (stats.errors.length) toast("Some files couldn't be read. See the details on this page.", 4000);
    else if (stats.groups.length && queue(getState()).length) { toast(headline); go('swipe'); }
  };

  const onJson = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length) run(files.map(file => ({ file, findPhoto: null })));
  };

  const onFolder = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const entries = entriesFromFolder(files);
    if (!entries.length) { toast('That folder has no result.json. Pick the folder Telegram made (ChatExport_…).', 5000); return; }
    run(entries);
  };

  const forget = async (gid: string, name: string) => {
    if (!(await askConfirm(`Forget "${name}"? Its posts are removed from this device. Your choices and notes stay.`))) return;
    forgetGroup(gid);
    markListChanged();
    toast(`Forgot ${name}`);
  };

  const groups = Object.values(state.groups).sort((a, b) => (b.last || 0) - (a.last || 0));

  return (
    <div className="view">
      <List className="list-flush">
        <Section header="Load a group">
          <div className="pad">
            <ol className="steps">
              <li>On a computer, open the group in Telegram Desktop.</li>
              <li>Tap ⋮, then <b>Export chat history</b>.</li>
              <li>Tick <b>Photos</b> only if you want pictures posted in the chat. Set format to <b>JSON</b> and pick a <b>From</b> date (2 months back the first time).</li>
              <li>Load the result here. Select several files at once to load several groups.</li>
            </ol>
            <div className="row">
              <Button onClick={() => jsonInput.current?.click()}>Choose result.json</Button>
              {folderPickerSupported && (
                <Button mode="bezeled" onClick={() => folderInput.current?.click()}>Choose export folder (with photos)</Button>
              )}
            </div>
            <input ref={jsonInput} type="file" accept=".json,application/json" multiple hidden onChange={onJson} />
            <input ref={folderInput} type="file" webkitdirectory="" multiple hidden onChange={onFolder} />
            {status && <p className="status">{status}</p>}
            <p className="hint">
              Files are read in your browser and aren't uploaded. Exports don't include profile pictures, so use <b>Open in Telegram</b> and
              tap the avatar. Pictures shown here disappear when you close the page; reload the folder to see them again.
            </p>
          </div>
        </Section>

        <Section header="Groups you can't export">
          <div className="pad">
            <p className="hint">If <b>Export chat history</b> is missing, the group has <b>Restrict saving content</b> on. Add the sellers
              you care about one by one, with their @username or a link to one of their messages.</p>
            <Button mode="bezeled" onClick={() => openAdd()}>Add seller</Button>
            {(() => { const n = Object.values(state.sellers).filter(x => x.added).length; return n ? <p className="hint">{plural(n, 'seller')} added by hand so far (Sellers tab).</p> : null; })()}
          </div>
        </Section>

        {cloudEnabled && <PhoneSync state={state} />}

        <Section header="Your groups">
          {groups.length === 0 && <Cell className="empty-cell">No groups loaded yet.</Cell>}
          {groups.map(g => (
            <div key={g.id}>
              <Cell
                multiline
                subtitle={`${plural(g.posts, 'post')} · ${plural(sellersInGroup(g.id), 'seller')} · ${fmtDate(g.first)} – ${fmtDate(g.last)}`}
                description={`Next export: set From to ${fmtDate(g.last, true)}`}
                after={<Button mode="plain" size="s" className="danger" onClick={() => forget(g.id, g.name)}>Forget</Button>}
              >
                {g.name}
              </Cell>
              {isPublicGroup(g) && <GroupUsername group={g} />}
            </div>
          ))}
        </Section>
      </List>
    </div>
  );
}
