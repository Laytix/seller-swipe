export const plural = (n: number, word: string) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;

export function fmtDate(t: number, withYear = false): string {
  if (!t) return '?';
  const d = new Date(t * 1000);
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  if (withYear || d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

export function initials(name: string): string {
  // Letters and digits only, so names like "Chioma <Store>" don't produce "C<".
  const parts = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  const first = (parts[0] || '?')[0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
}

// ---- Coercion for untrusted input (pasted backups, cloud-synced values) ----
export const num = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const str = (v: unknown, max = 5000): string => (typeof v === 'string' ? v : '').slice(0, max);
export const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Only links into Telegram are ever opened or stored from outside data. */
export const safeLink = (l: unknown): string =>
  typeof l === 'string' && (/^https:\/\/t\.me\/[A-Za-z0-9_/+-]+$/.test(l) || /^tg:\/\/user\?id=\d+$/.test(l)) ? l : '';

export const cleanCounts = (o: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries(obj(o)).map(([k, v]) => [String(k), num(v)]));

export const isUsername = (s: string) => /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(s);
