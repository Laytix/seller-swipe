export type ChoiceValue = 'keep' | 'maybe' | 'skip';

export const CHOICES: Record<ChoiceValue, string> = { keep: 'Keep', maybe: 'Maybe', skip: 'Skip' };

export const isChoice = (v: unknown): v is ChoiceValue => v === 'keep' || v === 'maybe' || v === 'skip';

/** One saved post. Short field names keep storage and sync small. */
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
  /** Came from another device through Telegram sync (replaced whenever a newer list arrives). */
  fromPile?: 1;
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
  /** Came from another device through Telegram sync. */
  fromPile?: 1;
}

export const isPublicGroup = (g: Group) => /^public_/.test(g.type || '');

export interface Choice { v: ChoiceValue; at: number }
export interface Note { t: string; at: number }
export interface Prefs { sort: 'active' | 'recent'; group: string }

/** What was last sent to / received from Telegram sync. */
export interface SyncInfo {
  pileId?: string;         // id of the seller list this device has (sent or received)
  pileDirty?: boolean;     // this device's own sellers changed since it last sent them
  sentAt?: number;
  sent?: { sellers: number; withPosts: number; toDecide: number; postsEach: number };
  receivedAt?: number;
  received?: number;       // sellers received
}

export interface State {
  v: 1;
  groups: Record<string, Group>;
  sellers: Record<string, Seller>;
  choices: Record<string, Choice>;
  notes: Record<string, Note>;
  prefs: Prefs;
  /** Choices removed by Undo, with when: lets other devices learn the removal. */
  undone: Record<string, number>;
  sync: SyncInfo;
}

export const emptyState = (): State => ({
  v: 1, groups: {}, sellers: {}, choices: {}, notes: {}, prefs: { sort: 'active', group: 'all' },
  undone: {}, sync: {},
});
