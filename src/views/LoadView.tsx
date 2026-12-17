import { Button, Cell, Input, List, Section } from '@telegram-apps/telegram-ui';
import { useRef, useState, type ChangeEvent } from 'react';
import { queue } from '../lib/actions';
import { cloudPushAll } from '../lib/cloud';
import { entriesFromFolder, forgetGroup, importFiles, sellersInGroup, setGroupUsername, summarize } from '../lib/importer';
import { getState } from '../lib/store';
import { askConfirm } from '../lib/telegram';
import { isPublicGroup, type Group, type State } from '../lib/types';
import { fmtDate, plural } from '../lib/util';
import { useToast } from '../toast';
import type { View } from '../App';

const folderPickerSupported = 'webkitdirectory' in document.createElement('input');

/** Public groups: the @username lets cards show Telegram's own view of a post, with the seller's photo. */
function GroupUsername({ group }: { group: Group }) {
  const toast = useToast();
  const [value, setValue] = useState(group.username ? '@' + group.username : '');
  const save = () => {
    if (!setGroupUsername(group.id, value)) { toast("That isn't a valid username. It looks like @lagosgadgets or t.me/lagosgadgets."); return; }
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

export function LoadView({ state, go }: { state: State; go: (v: View) => void }) {
  const toast = useToast();
  const jsonInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState('');

  const run = async (entries: Parameters<typeof importFiles>[0]) => {
    const stats = await importFiles(entries, setStatus);
    const { headline, full } = summarize(stats);
    setStatus(full);
    if (stats.groups.length) cloudPushAll(); // newly named sellers may have synced choices without names/links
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
