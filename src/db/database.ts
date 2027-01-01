import { DB_NAME, DB_VERSION, STORE_NAMES, type StoreName, type VocabDBSchema } from "./schema";

export interface OpenDatabaseOptions {
  /** Defaults to {@link DB_NAME}; overridable for tests. */
  name?: string;
  /** Defaults to {@link DB_VERSION}; overridable for upgrade tests. */
  version?: number;
}

const openPromises = new Map<string, Promise<IDBDatabase>>();

function cacheKey(name: string, version: number): string {
  return `${name}@${version}`;
}

/**
 * Create the v1 stores. Idempotent: existing stores are left untouched so a
 * version bump that does not change the schema never loses data.
 */
function createInitialStores(db: IDBDatabase): void {
  if (!db.objectStoreNames.contains("wordbooks")) {
    const wordbooks = db.createObjectStore("wordbooks", { keyPath: "id" });
    wordbooks.createIndex("by-createdAt", "createdAt", { unique: false });
  }
  if (!db.objectStoreNames.contains("entries")) {
    const entries = db.createObjectStore("entries", { keyPath: "id" });
    entries.createIndex("by-wordbookId", "wordbookId", { unique: false });
    entries.createIndex("by-normalizedHeadword", "normalizedHeadword", { unique: false });
  }
  if (!db.objectStoreNames.contains("importJobs")) {
    const importJobs = db.createObjectStore("importJobs", { keyPath: "id" });
    importJobs.createIndex("by-createdAt", "createdAt", { unique: false });
    importJobs.createIndex("by-wordbookId", "wordbookId", { unique: false });
  }
  if (!db.objectStoreNames.contains("dictCache")) {
    db.createObjectStore("dictCache", { keyPath: "key" });
  }
}

/**
 * Upgrade path. Each schema version adds its own step here; steps only ever
 * add stores/indexes or transform data in place — never delete the database.
 */
function runUpgrade(db: IDBDatabase, oldVersion: number): void {
  if (oldVersion < 1) {
    createInitialStores(db);
  }
  // Future versions: `if (oldVersion < 2) { ... }` etc.
}

/** Open (and cache) the vocabulary database, creating stores on first run. */
export function openVocabDatabase(options: OpenDatabaseOptions = {}): Promise<IDBDatabase> {
  const name = options.name ?? DB_NAME;
  const version = options.version ?? DB_VERSION;
  const key = cacheKey(name, version);
  const cached = openPromises.get(key);
  if (cached) {
    return cached;
  }

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, version);

    request.onupgradeneeded = (event) => {
      runUpgrade(request.result, (event as IDBVersionChangeEvent).oldVersion);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Failed to open IndexedDB"));
    request.onblocked = () => {
      reject(new Error("Opening the database is blocked by another connection"));
    };
  });

  openPromises.set(key, promise);
  // Do not cache failures: a later call should be able to retry.
  promise.catch(() => openPromises.delete(key));
  return promise;
}

/** Close and forget a cached connection (mainly for tests). */
export async function closeVocabDatabase(options: OpenDatabaseOptions = {}): Promise<void> {
  const name = options.name ?? DB_NAME;
  const version = options.version ?? DB_VERSION;
  const key = cacheKey(name, version);
  const promise = openPromises.get(key);
  openPromises.delete(key);
  if (!promise) {
    return;
  }
  const db = await promise.catch(() => null);
  db?.close();
}

/** Delete a whole database (mainly for tests). */
export function deleteVocabDatabase(name: string = DB_NAME): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("Failed to delete IndexedDB"));
    request.onblocked = () => resolve();
  });
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionToPromise(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
  });
}

async function withStore<S extends StoreName>(
  storeName: S,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest | IDBRequest[],
): Promise<void> {
  const db = await openVocabDatabase();
  const transaction = db.transaction(storeName, mode);
  const result = run(transaction.objectStore(storeName));
  await Promise.all([
    transactionToPromise(transaction),
    ...(Array.isArray(result) ? result : [result]).map((r) =>
      requestToPromise(r).catch(() => undefined),
    ),
  ]);
}

async function readFromStore<S extends StoreName, T>(
  storeName: S,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openVocabDatabase();
  const transaction = db.transaction(storeName, "readonly");
  const value = await requestToPromise(run(transaction.objectStore(storeName)));
  await transactionToPromise(transaction).catch(() => undefined);
  return value;
}

/** Insert or replace a record. */
export async function putRecord<S extends StoreName>(
  storeName: S,
  value: VocabDBSchema[S],
): Promise<void> {
  await withStore(storeName, "readwrite", (store) => store.put(value));
}

/** Fetch a record by key; resolves to `undefined` when absent. */
export async function getRecord<S extends StoreName>(
  storeName: S,
  key: IDBValidKey,
): Promise<VocabDBSchema[S] | undefined> {
  return readFromStore(storeName, (store) => store.get(key)) as Promise<
    VocabDBSchema[S] | undefined
  >;
}

/** Fetch every record in a store, unsorted. */
export async function getAllRecords<S extends StoreName>(
  storeName: S,
): Promise<Array<VocabDBSchema[S]>> {
  return readFromStore(storeName, (store) => store.getAll()) as Promise<Array<VocabDBSchema[S]>>;
}

/** Fetch records whose index value equals `key`. */
export async function getAllByIndex<S extends StoreName>(
  storeName: S,
  indexName: string,
  key: IDBValidKey,
): Promise<Array<VocabDBSchema[S]>> {
  return readFromStore(storeName, (store) => store.index(indexName).getAll(key)) as Promise<
    Array<VocabDBSchema[S]>
  >;
}

/** Delete a record by key. */
export async function deleteRecord<S extends StoreName>(
  storeName: S,
  key: IDBValidKey,
): Promise<void> {
  await withStore(storeName, "readwrite", (store) => store.delete(key));
}

/** Count records in a store. */
export async function countRecords(storeName: StoreName): Promise<number> {
  return readFromStore(storeName, (store) => store.count());
}

/** All store names that exist in the current schema (for diagnostics/tests). */
export function getStoreNames(db: IDBDatabase): StoreName[] {
  return STORE_NAMES.filter((name) => db.objectStoreNames.contains(name));
}
