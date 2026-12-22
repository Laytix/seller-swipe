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
  /** The account has been deleted (an export showed "Deleted Account"). Deletion is permanent. */
  deleted?: 1;
  /** Their posts' text was deleted from this device because you skipped them. */
  forgot?: 1;
  /** You added them by hand (Add seller), for a group that can't be exported: when you added or edited them. */
  added?: number;
  /** Added sellers: where you found them, as you typed it. */
  where?: string;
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
/** Swipe filter on deleted accounts. Default: live sellers, plus deleted ones that left a phone number or username. */
export type AccountsFilter = 'useful' | 'live' | 'deleted' | 'all';

export interface Prefs {
  sort: 'active' | 'recent';
  accounts: AccountsFilter;
  group: string;
  minPosts: number;   // Swipe filter: only sellers with at least this many posts
  days: number;       // Swipe filter: only sellers who posted in the last N days (0 = any time)
}

/** A seller's tags (lower case), and when they last changed (for sync). */
export interface TagSet { t: string[]; at: number }
export const MAX_TAGS = 20;
export const TAG_MAX_LEN = 24;

/** Normalise a typed tag: lower case, letters/numbers/spaces/&-, single spaces. '' if nothing is left. */
export function cleanTag(raw: string): string {
  return raw.toLowerCase().replace(/[^\p{L}\p{N} &-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, TAG_MAX_LEN).trim();
}

/** What was last sent to / received from Telegram sync. */
export interface SyncInfo {
  pileId?: string;         // id of the seller list this device has (sent or received)
  pileDirty?: boolean;     // this device's own sellers changed since it last sent them
  sentAt?: number;
  /** built: when the list was put together. cut: posts and newest post date of the last seller sent with posts, when not all fit. */
  sent?: { sellers: number; withPosts: number; toDecide: number; postsEach: number; built?: number; cut?: [number, number] };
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
  tags: Record<string, TagSet>;
  /** Added sellers you removed (or that were merged into an exported seller), with when: syncs the removal. */
  removed: Record<string, number>;
  sync: SyncInfo;
}

export const emptyState = (): State => ({
  v: 1, groups: {}, sellers: {}, choices: {}, notes: {}, prefs: { sort: 'active', accounts: 'useful', group: 'all', minPosts: 1, days: 0 },
  undone: {}, tags: {}, removed: {}, sync: {},
});
