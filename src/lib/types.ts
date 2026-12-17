export type ChoiceValue = 'keep' | 'maybe' | 'skip';

export const CHOICES: Record<ChoiceValue, string> = { keep: 'Keep', maybe: 'Maybe', skip: 'Skip' };

export const isChoice = (v: unknown): v is ChoiceValue => v === 'keep' || v === 'maybe' || v === 'skip';

/** One saved post. Short field names keep localStorage small. */
export interface Post {
  g: string;      // group id
  m: number;      // message id
  t: number;      // unix seconds
  x: string;      // text (trimmed)
  media: 0 | 1;   // had a photo/file
  ph: string;     // photo path inside the export folder ('' if none)
}

export interface Seller {
  id: string;                      // Telegram from_id, e.g. "user12345" or "channel678"
  name: string;
  groups: Record<string, number>;  // group id -> posts counted there
  posts: Post[];                   // newest first, capped
  total: number;
  first: number;
  last: number;
  contacts: string[];              // @mentions and phone numbers seen in their posts
  cloudLink?: string;              // link learned from sync/backup when posts aren't on this device
  /** Score per @username mentioned in their posts (lowercase, no @). Used to guess their own handle. */
  handles?: Record<string, number>;
  /** Their likely own username, guessed from their posts ("DM @x", or the same @x in several posts). */
  handle?: string;
}

export interface Group {
  id: string;
  name: string;
  type: string;                    // export type, e.g. "private_supergroup"
  ranges: [number, number][];      // message-id ranges already counted
  first: number;
  last: number;
  posts: number;
  loadedAt?: number;
  /** Public groups only: the group's @username (exports leave it out, so the user adds it). */
  username?: string;
}

export const isPublicGroup = (g: Group) => /^public_/.test(g.type || '');

export interface Choice { v: ChoiceValue; at: number }
export interface Note { t: string; at: number }
export interface Prefs { sort: 'active' | 'recent'; group: string }

export interface State {
  v: 1;
  groups: Record<string, Group>;
  sellers: Record<string, Seller>;
  choices: Record<string, Choice>;
  notes: Record<string, Note>;
  prefs: Prefs;
}

export const emptyState = (): State => ({
  v: 1, groups: {}, sellers: {}, choices: {}, notes: {}, prefs: { sort: 'active', group: 'all' },
});
