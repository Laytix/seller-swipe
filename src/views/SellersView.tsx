import { Cell, Input, List, Modal, Section, SegmentedControl } from '@telegram-apps/telegram-ui';
import { useDeferredValue, useState } from 'react';
import { decide } from '../lib/actions';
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
function haystack(s: Seller, note: string): string {
  const sig = `${s.total}|${s.posts.length}|${s.posts[0]?.m ?? ''}|${s.name}|${note}`;
  const hit = hay.get(s.id);
  if (hit?.sig === sig) return hit.text;
  const text = [s.name, note, s.contacts.join(' '), ...s.posts.map(p => p.x)].join('\n').toLowerCase();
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

  const tabOf = (s: Seller): ListTab => state.choices[s.id]?.v ?? 'todo';
  const all = Object.values(state.sellers);
  const counts: Record<ListTab, number> = { keep: 0, maybe: 0, skip: 0, todo: 0 };
  all.forEach(s => { counts[tabOf(s)]++; });

  // Typing stays responsive while tens of thousands of sellers are searched in the background.
  const q = useDeferredValue(query).trim().toLowerCase();
  const matches = (s: Seller) => !q || haystack(s, state.notes[s.id]?.t ?? '').includes(q);
  const rows = all.filter(s => tabOf(s) === tab && matches(s)).sort((a, b) => (b.last || 0) - (a.last || 0));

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

      <Input className="search" placeholder="Search names, notes, posts" value={query} onChange={e => setQuery(e.target.value)} />

      <List className="list-flush">
        <Section footer={rows.length > MAX_ROWS ? `Showing ${MAX_ROWS} of ${rows.length}. Search to narrow it down.` : undefined}>
          {rows.length === 0 && <Cell className="empty-cell">{q ? 'No matches.' : 'Nobody here yet.'}</Cell>}
          {rows.slice(0, MAX_ROWS).map(s => {
            const groups = Object.keys(s.groups).length;
            const meta = [s.total ? plural(s.total, 'post') : '', groups ? plural(groups, 'group') : '', s.last ? 'last ' + fmtDate(s.last) : '']
              .filter(Boolean).join(' · ');
            const note = state.notes[s.id]?.t;
            return (
              <Cell key={s.id} before={<SellerAvatar seller={s} size={40} />} subtitle={meta || 'Synced'} description={note || undefined}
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
            <SellerCard state={state} seller={open} onChoose={v => {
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
