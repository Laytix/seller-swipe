// One tab at a time. Each tab keeps everything in memory and saves it whole, so two open tabs would
// overwrite each other's choices. The newest tab takes over: the older one saves, then stops.
const NAME = 'seller-swipe';
const WAIT_MS = 3000; // how long the older tab gets to save before the lock is taken from it

let active = true;
/** False once another tab has taken over: this one must not save any more. */
export const isActiveTab = () => active;

/**
 * Become the active tab. Resolves once any other tab has saved and stopped.
 * `save` is called when another tab takes over; `onLost` when this tab has stopped.
 */
export async function claimTab(save: () => Promise<unknown>, onLost: () => void): Promise<void> {
  if (!navigator.locks || typeof BroadcastChannel === 'undefined') return;
  const bus = new BroadcastChannel(NAME);
  let release: (() => void) | null = null;
  const lose = () => { if (active) { active = false; onLost(); } };

  bus.onmessage = async () => {
    if (!release || !active) return;
    const saved = save(); // starts the save before this tab is marked as stopped
    lose();
    try { await saved; } finally { release(); }
  };

  const hold = (opts: LockOptions) => new Promise<boolean>(resolve => {
    navigator.locks.request(NAME, opts, lock => {
      if (!lock) { resolve(false); return undefined; }
      const held = new Promise<void>(r => { release = r; });
      resolve(true);
      return held;
    }).catch(() => { if (release) lose(); else resolve(false); }); // taken by another tab, or timed out waiting
  });

  if (await hold({ ifAvailable: true })) return;
  bus.postMessage('takeover');
  if (await hold({ signal: AbortSignal.timeout(WAIT_MS) })) return;
  await hold({ steal: true }); // the other tab is frozen; it saved when it was hidden
}
