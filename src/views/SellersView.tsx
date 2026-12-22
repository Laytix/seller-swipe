import { Button, Cell, Input, List, Modal, Section, SegmentedControl, Select, Textarea } from '@telegram-apps/telegram-ui';
import { useDeferredValue, useState } from 'react';
import { decide } from '../lib/actions';
import { isDeleted, leftContacts } from '../lib/deleted';
import { exportFileName, toCsv, toText, toTsv } from '../lib/exportList';
import { IN_TG } from '../lib/telegram';
import { CHOICES, type ChoiceValue, type Seller, type State } from '../lib/types';
import { fmtDate, plural } from '../lib/util';
import { SellerAvatar, SellerCard } from '../components/SellerCard';
import { useToast } from '../toast';

type ListTab = ChoiceValue | 'todo';
const TABS: { id: ListTab; label: string }[] = [
  { id: 'keep', label: 'Keep' }, { id: 'maybe', label: 'Maybe' }, { id: 'skip', label: 'Skip' }, { id: 'todo', label: 'To do' },
];
const MAX_ROWS = 300;

// Lower-cased searchable text per seller, rebuilt only when the seller or note changes.
const hay = new Map<string, { sig: string; text: string }>();
function haystack(s: Seller, note: string, tags: string[]): string {
  const sig = `${s.total}|${s.posts.length}|${s.posts[0]?.m ?? ''}|${s.name}|${note}|${tags.join(',')}`;
  const hit = hay.get(s.id);
  if (hit?.sig === sig) return hit.text;
  const text = [s.name, note, tags.join(' '), s.contacts.join(' '), ...s.posts.map(p => p.x)].join('\n').toLowerCase();
  hay.set(s.id, { sig, text });
  return text;
}

interface Props {
  state: State;
  detail: string | null;
  setDetail: (id: string | null) => void;
  openAdd: (editId?: string) => void;
}

export function SellersView({ state, detail, setDetail, openAdd }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<ListTab>('keep');
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('all');   // 'all', 'none' or a tag
  const [groupFilter, setGroupFilter] = useState('all');
  const [sort, setSort] = useState<'recent' | 'posts' | 'name'>('recent');
  const [acct, setAcct] = useState<'all' | 'live' | 'contacts' | 'empty'>('all');
  const [exporting, setExporting] = useState(false);
  const [exportOut, setExportOut] = useState<{ text: string; info: string } | null>(null);

  const tabOf = (s: Seller): ListTab => state.choices[s.id]?.v ?? 'todo';
  const all = Object.values(state.sellers);
  const counts: Record<ListTab, number> = { keep: 0, maybe: 0, skip: 0, todo: 0 };
  all.forEach(s => { counts[tabOf(s)]++; });

  // Typing stays responsive while tens of thousands of sellers are searched in the background.
  const q = useDeferredValue(query).trim().toLowerCase();
  const tagsOf = (s: Seller) => state.tags[s.id]?.t ?? [];
  const matches = (s: Seller) => !q || haystack(s, state.notes[s.id]?.t ?? '', tagsOf(s)).includes(q);
  const inTab = all.filter(s => tabOf(s) === tab);
  // Tags used by sellers in this tab, most used first.
  const tagCounts = new Map<string, number>();
  let untagged = 0;
  inTab.forEach(s => { const t = tagsOf(s); if (!t.length) untagged++; t.forEach(x => tagCounts.set(x, (tagCounts.get(x) || 0) + 1)); });
  const tagOptions = [...tagCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const tagOk = (s: Seller) => tagFilter === 'all' || (tagFilter === 'none' ? !tagsOf(s).length : tagsOf(s).includes(tagFilter));
  const groupOk = (s: Seller) => groupFilter === 'all' || s.groups[groupFilter] != null;
  const acctOk = (s: Seller) => acct === 'all' || (acct === 'live' ? !isDeleted(s)
    : isDeleted(s) && (acct === 'contacts' ? leftContacts(s) : !leftContacts(s)));
  const order = sort === 'name' ? (a: Seller, b: Seller) => a.name.localeCompare(b.name)
    : sort === 'posts' ? (a: Seller, b: Seller) => b.total - a.total || (b.last || 0) - (a.last || 0)
    : (a: Seller, b: Seller) => (b.last || 0) - (a.last || 0);
  const rows = inTab.filter(s => tagOk(s) && groupOk(s) && acctOk(s) && matches(s)).sort(order);
  const groups = Object.values(state.groups).sort((a, b) => a.name.localeCompare(b.name));

  // Skipped sellers aren't in the synced list, so a device that never had them only knows they're skipped.
  const unlisted = tab === 'skip' ? Object.keys(state.choices).filter(id => state.choices[id].v === 'skip' && !state.sellers[id]).length : 0;
  const footer = [
    rows.length > MAX_ROWS ? `Showing ${MAX_ROWS} of ${rows.length}. Search to narrow it down.` : '',
    unlisted ? `${plural(unlisted, rows.length ? 'more skipped seller' : 'skipped seller')} can't be shown here. Their details are only on the device where you loaded them.` : '',
  ].filter(Boolean).join(' ');

  const open = detail ? state.sellers[detail] : undefined;

  // What's being exported, in words: "Keep list, tag phones, group X".
  const listName = `${TABS.find(t => t.id === tab)!.label} list`;
  const filterWords = [
    tagFilter === 'none' ? 'no tag' : tagFilter !== 'all' && tagCounts.has(tagFilter) ? `tag ${tagFilter}` : '',
    groupFilter !== 'all' && state.groups[groupFilter] ? state.groups[groupFilter].name : '',
    acct === 'live' ? 'live accounts' : acct === 'contacts' ? 'deleted, with contacts' : acct === 'empty' ? 'deleted, no contacts' : '',
    q ? `search "${q}"` : '',
  ].filter(Boolean);
  const exportTitle = [listName, ...filterWords].join(', ');

  const copyOut = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setExportOut({ text, info: `Copied ${what}.` });
      toast('Copied');
    } catch {
      setExportOut({ text, info: `Select the text below and copy it.` });
    }
  };
  const copyText = () => copyOut(toText(state, rows, exportTitle),
    `${plural(rows.length, 'seller')} as text. Paste into Saved Messages or a note; Telegram splits long messages by itself`);
  const copySheet = () => copyOut(toTsv(state, rows),
    `${plural(rows.length, 'row')}. Paste into an empty Google Sheets or Excel sheet: each detail lands in its own column`);
  const saveCsv = () => {
    const blob = new Blob([toCsv(state, rows)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = exportFileName(exportTitle);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    setExportOut(null);
    toast('Saved ' + a.download);
  };

  return (
    <div className="view">
      <SegmentedControl>
        {TABS.map(t => (
          <SegmentedControl.Item key={t.id} selected={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label} <span className="seg-n">{counts[t.id]}</span>
          </SegmentedControl.Item>
        ))}
      </SegmentedControl>

      <Input className="search" placeholder="Search names, notes, tags, posts" value={query} onChange={e => setQuery(e.target.value)} />

      <div className="list-filters">
        <Select header="Tag" value={tagFilter === 'all' || tagFilter === 'none' || tagCounts.has(tagFilter) ? tagFilter : 'all'}
          onChange={e => setTagFilter(e.target.value)}>
          <option value="all">All tags</option>
          {tagOptions.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}
          <option value="none">No tag ({untagged})</option>
        </Select>
        <Select header="Group" value={groupFilter} onChange={e => setGroupFilter(e.target.value)}>
          <option value="all">All groups</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <Select header="Accounts" value={acct} onChange={e => setAcct(e.target.value as typeof acct)}>
          <option value="all">All accounts</option>
          <option value="live">Live only</option>
          <option value="contacts">Deleted, with contacts</option>
          <option value="empty">Deleted, no contacts</option>
        </Select>
        <Select header="Sort" value={sort} onChange={e => setSort(e.target.value as typeof sort)}>
          <option value="recent">Last posted</option>
          <option value="posts">Most posts</option>
          <option value="name">Name A–Z</option>
        </Select>
      </div>

      <div className="export-row">
        <span>{rows.length ? `${plural(rows.length, 'seller')}${filterWords.length ? (rows.length === 1 ? ' matches' : ' match') : ''}` : ''}</span>
        <span className="export-links">
          <button className="linkish" onClick={() => openAdd()}>+ Add seller</button>
          {rows.length > 0 && <button className="linkish" onClick={() => { setExportOut(null); setExporting(true); }}>Export</button>}
        </span>
      </div>

      <List className="list-flush">
        <Section footer={footer || undefined}>
          {rows.length === 0 && <Cell className="empty-cell">{q || tagFilter !== 'all' || groupFilter !== 'all' || acct !== 'all' ? 'No matches.' : 'Nobody here yet.'}</Cell>}
          {rows.slice(0, MAX_ROWS).map(s => {
            const groups = Object.keys(s.groups).length;
            const meta = [s.added ? 'Added by you' : '', isDeleted(s) ? 'Deleted account' : '', s.total ? plural(s.total, 'post') : '', groups ? plural(groups, 'group') : '', s.last ? 'last ' + fmtDate(s.last) : '']
              .filter(Boolean).join(' · ');
            const note = state.notes[s.id]?.t;
            const tags = tagsOf(s);
            const desc = tags.length || note
              ? <>{tags.length > 0 && <span className="row-tags">{tags.map(t => <span key={t} className="row-tag">{t}</span>)}</span>}{note}</>
              : undefined;
            return (
              <Cell key={s.id} before={<SellerAvatar seller={s} size={40} />} subtitle={meta || 'Synced'} description={desc}
                onClick={() => setDetail(s.id)}>
                {s.name}
              </Cell>
            );
          })}
        </Section>
      </List>

      <Modal className="seller-modal" open={exporting} onOpenChange={o => { if (!o) setExporting(false); }} header={<Modal.Header>Export</Modal.Header>}>
        {exporting && (
          <div className="modal-body export-body">
            <p><b>{exportTitle}</b>: {plural(rows.length, 'seller')}, in the order shown.</p>
            <p className="hint">Each seller comes with their tags, note, phone numbers, username, a Telegram link (their profile if
              they gave a username, otherwise their latest post), groups, post count, dates and their latest post.</p>
            <div className="export-buttons">
              <Button mode="filled" stretched onClick={copyText}>Copy as text</Button>
              <Button mode="bezeled" stretched onClick={copySheet}>Copy for a spreadsheet</Button>
              {!IN_TG && <Button mode="bezeled" stretched onClick={saveCsv}>Save as CSV file</Button>}
            </div>
            {IN_TG && <p className="hint">To get a file, open the app in a browser on your computer, where Save as CSV file is offered.
              Or paste into Google Sheets and download from there.</p>}
            {exportOut && (
              <>
                <p className="hint">{exportOut.info}</p>
                <Textarea readOnly value={exportOut.text} rows={8} onFocus={e => e.currentTarget.select()} />
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal className="seller-modal" open={!!open} onOpenChange={o => { if (!o) setDetail(null); }} header={<Modal.Header />}>
        {open && (
          <div className="modal-body">
            <SellerCard state={state} seller={open} onOpenSeller={setDetail}
              onEdit={open.added ? () => { setDetail(null); openAdd(open.id); } : undefined} onChoose={v => {
              decide(open.id, v);
              setDetail(null);
              toast(`${open.name} → ${CHOICES[v]}`);
            }} />
          </div>
        )}
      </Modal>
    </div>
  );
}
