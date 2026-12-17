// Small stroke icons for the tab bar.
const props = { width: 28, height: 28, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export const SwipeIcon = () => (
  <svg {...props}><rect x="6" y="3.5" width="12" height="17" rx="2.5" transform="rotate(8 12 12)" /><path d="M3 9l-1.5 3L3 15M21 9l1.5 3L21 15" /></svg>
);
export const SellersIcon = () => (
  <svg {...props}><circle cx="9" cy="8" r="3.2" /><path d="M3 19.5c.7-3.2 3.1-5 6-5s5.3 1.8 6 5" /><circle cx="17" cy="9" r="2.4" /><path d="M16.5 14.2c2.4.2 4 1.7 4.5 4.3" /></svg>
);
export const LoadIcon = () => (
  <svg {...props}><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5" /><path d="M4 16.5V19a1.5 1.5 0 001.5 1.5h13A1.5 1.5 0 0020 19v-2.5" /></svg>
);
export const BackupIcon = () => (
  <svg {...props}><path d="M12 3l7.5 3v5.5c0 4.5-3.2 8-7.5 9.5-4.3-1.5-7.5-5-7.5-9.5V6z" /><path d="M9 12l2 2 4-4" /></svg>
);
