import { Button, Placeholder, Select } from '@telegram-apps/telegram-ui';
import { useEffect, useRef } from 'react';
import { canUndo, decide, deletedHidden, hiddenByFilters, newestPost, queue, undo, unpin } from '../lib/actions';
import { sellerLink } from '../lib/links';
import { update } from '../lib/store';
import { openLink } from '../lib/telegram';
import type { AccountsFilter, ChoiceValue, State } from '../lib/types';
import { fmtDate, plural } from '../lib/util';
import { SellerCard } from '../components/SellerCard';
import { useToast } from '../toast';
import type { View } from '../App';

const SWIPE_DISTANCE = 110;

export function SwipeView({ state, go, openSeller, openAdd }: {
  state: State; go: (v: View) => void; openSeller: (id: string) => void; openAdd: (editId?: string) => void;
}) {
  const toast = useToast();
  const list = queue(state);
  const current = list[0];
  const cardRef = useRef<HTMLElement>(null);
  const busy = useRef(false);
  const chooseRef = useRef<(v: ChoiceValue) => void>(() => {});

  // Fly the card out, then record the choice (the next card renders fresh via `key`).
  const choose = (v: ChoiceValue) => {
    const card = cardRef.current;
    if (!current || busy.current) return;
    busy.current = true;
    if (card) {
      const dir = v === 'keep' ? 1 : v === 'skip' ? -1 : 0;
      card.style.transition = 'transform .22s ease-in, opacity .22s ease-in';
      card.style.transform = dir ? `translateX(${dir * 130}%) rotate(${dir * 14}deg)` : 'translateY(-40px) scale(.95)';
      card.style.opacity = '0';
    }
    const id = current.id;
    setTimeout(() => { busy.current = false; decide(id, v); window.scrollTo({ top: 0 }); }, 220);
  };

  chooseRef.current = choose;

  const doUndo = () => { if (undo()) toast('Undone'); };

  // Keyboard: ← skip, ↓/↑ maybe, → keep, O open, Z undo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, select') || e.altKey || e.metaKey) return;
      if (e.key === 'z' || e.key === 'Z') { doUndo(); return; }
      if (e.ctrlKey || !current) return;
      const map: Record<string, ChoiceValue> = { ArrowLeft: 'skip', ArrowRight: 'keep', ArrowDown: 'maybe', ArrowUp: 'maybe' };
      if (map[e.key]) { e.preventDefault(); choose(map[e.key]); }
      else if (e.key === 'o' || e.key === 'O') openLink(sellerLink(state, current));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Drag horizontally to decide; vertical movement stays normal scrolling. Set up once per card: sync
  // re-renders the app at any moment, and that mustn't end a drag halfway.
  const currentId = current?.id;
  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    let drag: { x: number; y: number; dx: number; active: boolean; pid: number } | null = null;
    const reset = () => {
      card.classList.remove('dragging');
      card.style.transform = '';
      card.style.setProperty('--keep-o', '0');
      card.style.setProperty('--skip-o', '0');
    };
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (busy.current || e.button > 0 || t.closest('button, textarea, a, input, select, img')) return;
      drag = { x: e.clientX, y: e.clientY, dx: 0, active: false, pid: e.pointerId };
    };
    const move = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.active) {
        if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          drag.active = true;
          card.classList.add('dragging');
          try { card.setPointerCapture(e.pointerId); } catch { /* ignore */ }
          window.getSelection()?.removeAllRanges();
        } else if (Math.abs(dy) > 12) { drag = null; return; }
        else return;
      }
      drag.dx = dx;
      card.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
      card.style.setProperty('--keep-o', String(Math.max(0, Math.min(1, dx / SWIPE_DISTANCE))));
      card.style.setProperty('--skip-o', String(Math.max(0, Math.min(1, -dx / SWIPE_DISTANCE))));
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.pid) return;
      const d = drag;
      drag = null;
      if (!d.active) return;
      card.classList.remove('dragging');
      if (Math.abs(d.dx) > SWIPE_DISTANCE) chooseRef.current(d.dx > 0 ? 'keep' : 'skip');
      else reset();
    };
    card.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      card.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [currentId]);

  const groups = Object.values(state.groups).sort((a, b) => a.name.localeCompare(b.name));
  const groupValue = state.prefs.group === 'all' || state.groups[state.prefs.group] ? state.prefs.group : 'all';

  const hidden = hiddenByFilters(state);
  const goneHidden = deletedHidden(state);
  const filtered = state.prefs.minPosts > 1 || state.prefs.days > 0 || state.prefs.accounts !== 'useful';
  const setPref = (fn: (p: State['prefs']) => void) => { unpin(); update(s => fn(s.prefs), { sellers: false }); };
  const clearFilters = () => setPref(p => { p.minPosts = 1; p.days = 0; p.accounts = 'useful'; });

  let body;
  if (current) {
    body = (
      <>
        <p className="progress">
          {plural(list.length, state.prefs.accounts === 'deleted' ? 'deleted account' : 'seller')} to go
          {hidden ? ` · ${hidden.toLocaleString('en')} hidden by filters` : ''}
          {goneHidden ? ` · ${plural(goneHidden, 'deleted account')} hidden` : ''}
        </p>
        <SellerCard key={current.id} ref={cardRef} state={state} seller={current} onChoose={choose} onOpenSeller={openSeller}
          onEdit={current.added ? () => openAdd(current.id) : undefined} />
      </>
    );
  } else if (hidden || (filtered && goneHidden)) {
    const n = hidden + (state.prefs.accounts !== 'useful' ? goneHidden : 0);
    body = (
      <Placeholder
        header="Nobody left with these filters"
        description={`${plural(n, 'more seller')} left to decide ${n === 1 ? 'is' : 'are'} hidden by your filters.`}
        action={<Button onClick={clearFilters}>Show everyone</Button>}
      />
    );
  } else {
    const withPosts = Object.values(state.sellers).filter(s => s.posts.length || s.added).length;
    const saved = Object.keys(state.sellers).length;
    if (!withPosts) {
      body = (
        <Placeholder
          header={saved ? 'Nothing to swipe here' : 'No sellers yet'}
          description={(saved ? (saved === 1 ? 'Your saved seller is in Sellers. ' : `Your ${saved} saved sellers are in Sellers. `) : '') +
            'Load a group export to start sorting its sellers.'}
          action={
            <div className="row center">
              <Button onClick={() => go('load')}>Load a group</Button>
              {saved > 0 && <Button mode="bezeled" onClick={() => go('sellers')}>See your sellers</Button>}
            </div>
          }
        />
      );
    } else {
      const c = { keep: 0, maybe: 0, skip: 0 };
      Object.values(state.choices).forEach(x => { c[x.v]++; });
      body = (
        <Placeholder
          header="All caught up"
          description={`${c.keep} kept · ${c.maybe} maybe${groupValue !== 'all' ? ' in this group' : ''}. Load a newer export to see new sellers.`}
          action={
            <div className="row center">
              <Button onClick={() => go('sellers')}>See your sellers</Button>
              <Button mode="bezeled" onClick={() => go('load')}>Load more</Button>
            </div>
          }
        />
      );
    }
  }

  return (
    <div className="view">
      <div className="toolbar">
        <Select header="Group" value={groupValue}
          onChange={e => { unpin(); update(s => { s.prefs.group = e.target.value; }, { sellers: false }); }}>
          <option value="all">All groups</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </Select>
        <Select header="Order" value={state.prefs.sort}
          onChange={e => setPref(p => { p.sort = e.target.value === 'recent' ? 'recent' : 'active'; })}>
          <option value="active">Most posts</option>
          <option value="recent">Newest</option>
        </Select>
        <Select header="Accounts" value={state.prefs.accounts}
          onChange={e => setPref(p => { p.accounts = e.target.value as AccountsFilter; })}>
          <option value="useful">Live + deleted with contacts</option>
          <option value="live">Live only</option>
          <option value="deleted">Deleted, with contacts</option>
          <option value="all">Everyone</option>
        </Select>
        <Select header="Posts" value={String(state.prefs.minPosts)}
          onChange={e => setPref(p => { p.minPosts = Number(e.target.value) || 1; })}>
          <option value="1">Any number</option>
          <option value="2">2 or more</option>
          <option value="3">3 or more</option>
          <option value="5">5 or more</option>
          <option value="10">10 or more</option>
        </Select>
        <Select header="Active" value={String(state.prefs.days)}
          onChange={e => setPref(p => { p.days = Number(e.target.value) || 0; })}>
          <option value="0">Any time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </Select>
      </div>
      {filtered && (
        <div className="filter-note">
          Filters on.{state.prefs.days > 0 ? ` Active counts back from your newest loaded post (${fmtDate(newestPost(state))}).` : ''}{' '}
          <button className="linkish" onClick={clearFilters}>Clear</button>
        </div>
      )}
      {canUndo() && <div className="undo-row"><Button mode="plain" size="s" onClick={doUndo}>Undo last choice</Button></div>}
      {body}
      <p className="keys">Keys: ← skip · ↓ maybe · → keep · O open · Z undo</p>
    </div>
  );
}
