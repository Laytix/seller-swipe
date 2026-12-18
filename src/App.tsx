import { AppRoot, Tabbar } from '@telegram-apps/telegram-ui';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { queue } from './lib/actions';
import { cloudSync, setCloudErrorHandler } from './lib/cloud';
import { getState, setSaveErrorHandler, useAppState } from './lib/store';
import { tg, tgAtLeast } from './lib/telegram';
import { AddSellerModal } from './components/AddSeller';
import { BackupIcon, LoadIcon, SellersIcon, SwipeIcon } from './components/Icons';
import { ToastProvider, useToast } from './toast';
import { BackupView } from './views/BackupView';
import { LoadView } from './views/LoadView';
import { SellersView } from './views/SellersView';
import { SwipeView } from './views/SwipeView';

export type View = 'swipe' | 'sellers' | 'load' | 'backup';

export function App() {
  return (
    <AppRoot>
      <ToastProvider>
        <Shell />
      </ToastProvider>
    </AppRoot>
  );
}

function Shell() {
  const state = useAppState();
  const toast = useToast();
  const [view, setView] = useState<View>(() => (Object.keys(getState().sellers).length ? 'swipe' : 'load'));
  const [detail, setDetail] = useState<string | null>(null);
  // The Add seller form: null closed, '' adding, an id editing that added seller.
  const [adding, setAdding] = useState<string | null>(null);
  const openAdd = (editId = '') => setAdding(editId);
  const tabbar = useRef<HTMLDivElement>(null);

  const go = (v: View) => { setDetail(null); setView(v); window.scrollTo({ top: 0 }); };
  // Open one seller's sheet (e.g. the live account a deleted one probably moved to).
  const openSeller = (id: string) => { setView('sellers'); setDetail(id); };

  // Error messages from the storage and sync layers.
  useEffect(() => {
    setSaveErrorHandler(() => toast('Browser storage is full. Copy a backup, then forget old groups on the Load tab.', 7000));
    setCloudErrorHandler(msg => toast(msg, 5000));
  }, [toast]);

  // Sync with Telegram on start. When a seller list arrives (e.g. on a phone), go and swipe it.
  useEffect(() => {
    void cloudSync().then(received => {
      if (received && queue(getState()).length) {
        setView(v => (v === 'load' ? 'swipe' : v));
        toast('Seller list received from your other device');
      }
    });
  }, [toast]);

  // Telegram's back button: closes the open seller, otherwise returns to Swipe.
  useEffect(() => {
    if (!tgAtLeast('6.1') || !tg) return;
    const back = tg.BackButton;
    if (detail || view !== 'swipe') back.show(); else back.hide();
    const onBack = () => { if (detail) setDetail(null); else go('swipe'); };
    back.onClick(onBack);
    return () => { back.offClick(onBack); };
  }, [detail, view]);

  // Keep the sticky choice buttons just above the tab bar.
  useLayoutEffect(() => {
    // The kit's Tabbar is position:fixed, so measure it rather than its wrapper.
    const el = tabbar.current?.firstElementChild as HTMLElement | null;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--tabbar-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const todo = queue(state).length;
  const tabs: { id: View; text: string; icon: JSX.Element }[] = [
    { id: 'swipe', text: todo ? `Swipe (${todo > 999 ? '999+' : todo})` : 'Swipe', icon: <SwipeIcon /> },
    { id: 'sellers', text: 'Sellers', icon: <SellersIcon /> },
    { id: 'load', text: 'Load', icon: <LoadIcon /> },
    { id: 'backup', text: 'Backup', icon: <BackupIcon /> },
  ];

  return (
    <>
      <main className="main">
        {view === 'swipe' && <SwipeView state={state} go={go} openSeller={openSeller} openAdd={openAdd} />}
        {view === 'sellers' && <SellersView state={state} detail={detail} setDetail={setDetail} openAdd={openAdd} />}
        {view === 'load' && <LoadView state={state} go={go} openAdd={openAdd} />}
        {view === 'backup' && <BackupView go={go} />}
      </main>
      <AddSellerModal state={state} open={adding !== null} editing={adding ? state.sellers[adding] : undefined}
        onClose={() => setAdding(null)} onOpenSeller={openSeller} />
      <div ref={tabbar} className="tabbar-wrap">
        <Tabbar>
          {tabs.map(t => (
            <Tabbar.Item key={t.id} text={t.text} selected={view === t.id} onClick={() => go(t.id)}>
              {t.icon}
            </Tabbar.Item>
          ))}
        </Tabbar>
      </div>
    </>
  );
}
