// Minimal IndexedDB key-value store. Browser localStorage caps out around 5 MB, which a few
// thousand sellers' posts outgrow; IndexedDB allows far more.
const DB_NAME = 'seller-swipe';
const STORE = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;

function openVersion(version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
    const req = version ? indexedDB.open(DB_NAME, version) : indexedDB.open(DB_NAME);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = openVersion().then(db => {
      if (db.objectStoreNames.contains(STORE)) return db;
      // The database exists without our table (an interrupted first run): add it with a version bump.
      const next = db.version + 1;
      db.close();
      return openVersion(next);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return open().then(db => new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req ? req.result : undefined);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
  }));
}

export const idbGet = <T>(key: string) => run<T>('readonly', s => s.get(key) as IDBRequest<T>);
export const idbSet = (key: string, value: unknown) => run('readwrite', s => { s.put(value, key); }).then(() => undefined);
export const idbClear = () => run('readwrite', s => { s.clear(); }).then(() => undefined);
