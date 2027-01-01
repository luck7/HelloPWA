import {
  DB_NAME,
  DB_VERSION,
  STORE_NAMES,
  type StoreName,
  type VocabDBSchema,
  type WordEntry,
} from "./schema";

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
function runUpgrade(
  db: IDBDatabase,
  oldVersion: number,
  targetVersion: number,
  transaction: IDBTransaction,
): void {
  // Each step receives a `done` callback invoked when its cursor is
  // exhausted; steps run strictly in order so their updates never race.
  type UpgradeStep = (done: () => void) => void;
  const steps: UpgradeStep[] = [];

  if (oldVersion < 1 && targetVersion >= 1) {
    steps.push((done) => {
      createInitialStores(db);
      done();
    });
  }

  if (oldVersion < 2 && targetVersion >= 2) {
    // v2: WordEntry gains a user `note` field; backfill existing records.
    steps.push((done) => {
      const store = transaction.objectStore("entries");
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          done();
          return;
        }
        const value = cursor.value as { note?: unknown };
        if (typeof value.note !== "string") {
          value.note = "";
          cursor.update(value);
        }
        cursor.continue();
      };
      request.onerror = () => done();
    });
  }

  if (oldVersion < 3 && targetVersion >= 3) {
    // v3: ImportJob gains sourceType / overwritten / invalidCount; backfill.
    steps.push((done) => {
      const store = transaction.objectStore("importJobs");
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          done();
          return;
        }
        const value = cursor.value as Record<string, unknown>;
        if (typeof value.sourceType !== "string") {
          value.sourceType = "file";
        }
        if (typeof value.overwritten !== "number") {
          value.overwritten = 0;
        }
        if (typeof value.invalidCount !== "number") {
          value.invalidCount = 0;
        }
        cursor.update(value);
        cursor.continue();
      };
      request.onerror = () => done();
    });
  }

  if (oldVersion < 4 && targetVersion >= 4) {
    // v4: WordEntry flat phonetic/partOfSpeech/definitions/examples become
    // senses[]; add enrichStatus + dictSource. Existing content is kept as
    // a single sense so nothing is lost.
    steps.push((done) => {
      const store = transaction.objectStore("entries");
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          done();
          return;
        }
        const value = cursor.value as Record<string, unknown>;
        if (!Array.isArray(value.senses)) {
          const definitions = Array.isArray(value.definitions) ? value.definitions : [];
          const examples = Array.isArray(value.examples) ? value.examples : [];
          const phonetic = typeof value.phonetic === "string" ? value.phonetic : "";
          const partOfSpeech = typeof value.partOfSpeech === "string" ? value.partOfSpeech : "";
          const hasContent =
            phonetic !== "" || partOfSpeech !== "" || definitions.length > 0 || examples.length > 0;
          value.senses = hasContent ? [{ partOfSpeech, phonetic, definitions, examples }] : [];
          value.enrichStatus = hasContent ? "done" : "pending";
        }
        if (typeof value.enrichStatus !== "string") {
          value.enrichStatus = "pending";
        }
        if (value.dictSource === undefined) {
          value.dictSource = null;
        }
        delete value.phonetic;
        delete value.partOfSpeech;
        delete value.definitions;
        delete value.examples;
        cursor.update(value);
        cursor.continue();
      };
      request.onerror = () => done();
    });
  }

  if (oldVersion < 5 && targetVersion >= 5) {
    // v5: Sense gains definitionsZh (Chinese definitions); backfill [] on
    // stored entries and on senses cached in dictCache payloads.
    const backfillSenses = (value: Record<string, unknown>) => {
      if (Array.isArray(value.senses)) {
        for (const sense of value.senses as Array<Record<string, unknown>>) {
          if (!Array.isArray(sense.definitionsZh)) {
            sense.definitionsZh = [];
          }
        }
      }
    };
    steps.push((done) => {
      const store = transaction.objectStore("entries");
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          // Entries done: continue with the dictCache store.
          const cacheStore = transaction.objectStore("dictCache");
          const cacheRequest = cacheStore.openCursor();
          cacheRequest.onsuccess = () => {
            const cacheCursor = cacheRequest.result;
            if (!cacheCursor) {
              done();
              return;
            }
            const value = cacheCursor.value as Record<string, unknown>;
            const payload = value.payload as Record<string, unknown> | undefined;
            if (payload && Array.isArray(payload.senses)) {
              backfillSenses(payload);
              cacheCursor.update(value);
            }
            cacheCursor.continue();
          };
          cacheRequest.onerror = () => done();
          return;
        }
        const value = cursor.value as Record<string, unknown>;
        backfillSenses(value);
        cursor.update(value);
        cursor.continue();
      };
      request.onerror = () => done();
    });
  }

  if (oldVersion < 6 && targetVersion >= 6) {
    // v6: WordEntry gains reviewCount / lastReviewedAt for the study queue;
    // backfill defaults on existing entries.
    steps.push((done) => {
      const store = transaction.objectStore("entries");
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) {
          done();
          return;
        }
        const value = cursor.value as Record<string, unknown>;
        if (typeof value.reviewCount !== "number") {
          value.reviewCount = 0;
        }
        if (value.lastReviewedAt !== null && typeof value.lastReviewedAt !== "number") {
          value.lastReviewedAt = null;
        }
        cursor.update(value);
        cursor.continue();
      };
      request.onerror = () => done();
    });
  }

  const runNext = (index: number): void => {
    if (index < steps.length) {
      (steps[index] as UpgradeStep)(() => runNext(index + 1));
    }
  };
  runNext(0);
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
      const versionEvent = event as IDBVersionChangeEvent;
      // The upgrade transaction is non-null during onupgradeneeded.
      runUpgrade(
        request.result,
        versionEvent.oldVersion,
        version,
        request.transaction as IDBTransaction,
      );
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

/**
 * Run `run` inside a single transaction spanning several stores. Requests
 * scheduled synchronously (or from request handlers, e.g. cursor callbacks)
 * keep the transaction alive until they finish; the returned promise
 * resolves on transaction commit.
 */
async function withStores(
  storeNames: readonly StoreName[],
  mode: IDBTransactionMode,
  run: (getStore: (name: StoreName) => IDBObjectStore) => void,
): Promise<void> {
  const db = await openVocabDatabase();
  const transaction = db.transaction([...storeNames], mode);
  run((name) => transaction.objectStore(name));
  await transactionToPromise(transaction);
}

/** Delete a wordbook and every entry it owns, atomically (no orphan entries). */
export async function deleteWordbookWithEntries(wordbookId: string): Promise<void> {
  await withStores(["wordbooks", "entries"], "readwrite", (getStore) => {
    const entriesStore = getStore("entries");
    const request = entriesStore.index("by-wordbookId").getAll(wordbookId);
    request.onsuccess = () => {
      for (const entry of request.result as WordEntry[]) {
        entriesStore.delete(entry.id);
      }
    };
    getStore("wordbooks").delete(wordbookId);
  });
}

/** Delete several entries in one transaction. */
export async function deleteEntriesByIds(entryIds: readonly string[]): Promise<void> {
  if (entryIds.length === 0) {
    return;
  }
  await withStores(["entries"], "readwrite", (getStore) => {
    const store = getStore("entries");
    for (const id of entryIds) {
      store.delete(id);
    }
  });
}

/** Insert/replace many entries inside a single transaction (import batches). */
export async function putEntriesBatch(entries: readonly WordEntry[]): Promise<void> {
  if (entries.length === 0) {
    return;
  }
  await withStores(["entries"], "readwrite", (getStore) => {
    const store = getStore("entries");
    for (const entry of entries) {
      store.put(entry);
    }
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
