import { Cell, Input, List, Modal, Section, SegmentedControl, Select } from '@telegram-apps/telegram-ui';
import { useDeferredValue, useState } from 'react';
import { decide } from '../lib/actions';
import { isDeleted, leftContacts } from '../lib/deleted';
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
}

export function SellersView({ state, detail, setDetail }: Props) {
  const toast = useToast();
  const [tab, setTab] = useState<ListTab>('keep');
  const [query, setQuery] = useState('');
  const [tagFilter, setTagFilter] = useState('all');   // 'all', 'none' or a tag
  const [groupFilter, setGroupFilter] = useState('all');
  const [sort, setSort] = useState<'recent' | 'posts' | 'name'>('recent');
  const [acct, setAcct] = useState<'all' | 'live' | 'contacts' | 'empty'>('all');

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

  const open = detail ? state.sellers[detail] : undefined;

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

      <List className="list-flush">
        <Section footer={rows.length > MAX_ROWS ? `Showing ${MAX_ROWS} of ${rows.length}. Search to narrow it down.` : undefined}>
          {rows.length === 0 && <Cell className="empty-cell">{q || tagFilter !== 'all' || groupFilter !== 'all' || acct !== 'all' ? 'No matches.' : 'Nobody here yet.'}</Cell>}
          {rows.slice(0, MAX_ROWS).map(s => {
            const groups = Object.keys(s.groups).length;
            const meta = [isDeleted(s) ? 'Deleted account' : '', s.total ? plural(s.total, 'post') : '', groups ? plural(groups, 'group') : '', s.last ? 'last ' + fmtDate(s.last) : '']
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

      <Modal className="seller-modal" open={!!open} onOpenChange={o => { if (!o) setDetail(null); }} header={<Modal.Header />}>
        {open && (
          <div className="modal-body">
            <SellerCard state={state} seller={open} onOpenSeller={setDetail} onChoose={v => {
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
