import {
  DB_NAME,
  SCHEMA_VERSION,
  STORE_LABELS,
  STORE_NAMES,
  type StoreName,
  type StoreStat,
} from "../domain/models";

interface IndexSpec {
  name: string;
  keyPath: string | string[];
  unique?: boolean;
}

export interface StoreSpec {
  keyPath: string;
  indexes: IndexSpec[];
}

/** 各 object store 结构与索引定义；后续版本升级在此追加迁移步骤。 */
export const STORE_SCHEMAS: Record<StoreName, StoreSpec> = {
  satellites: {
    keyPath: "id",
    indexes: [{ name: "by_code", keyPath: "code", unique: true }],
  },
  stations: {
    keyPath: "id",
    indexes: [{ name: "by_code", keyPath: "code", unique: true }],
  },
  devices: {
    keyPath: "id",
    indexes: [
      { name: "by_code", keyPath: "code", unique: true },
      { name: "by_stationId", keyPath: "stationId" },
      { name: "by_status", keyPath: "status" },
    ],
  },
  overpasses: {
    keyPath: "id",
    indexes: [
      { name: "by_satelliteId", keyPath: "satelliteId" },
      { name: "by_stationId", keyPath: "stationId" },
      { name: "by_startTime", keyPath: "startTime" },
      { name: "by_satellite_station", keyPath: ["satelliteId", "stationId"] },
    ],
  },
  tasks: {
    keyPath: "id",
    indexes: [
      { name: "by_satelliteId", keyPath: "satelliteId" },
      { name: "by_stationId", keyPath: "stationId" },
      { name: "by_overpassId", keyPath: "overpassId" },
      { name: "by_startAt", keyPath: "startAt" },
    ],
  },
  templates: {
    keyPath: "id",
    indexes: [{ name: "by_stationId", keyPath: "stationId" }],
  },
  activityLogs: {
    keyPath: "id",
    indexes: [
      { name: "by_createdAt", keyPath: "createdAt" },
      { name: "by_entityType", keyPath: "entityType" },
    ],
  },
  settings: {
    keyPath: "key",
    indexes: [],
  },
};

let dbPromise: Promise<IDBDatabase> | null = null;
let dbInstance: IDBDatabase | null = null;

export function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== "undefined";
}

function upgradeSchema(db: IDBDatabase, oldVersion: number): void {
  if (oldVersion < 1) {
    for (const store of STORE_NAMES) {
      const spec = STORE_SCHEMAS[store];
      const objectStore = db.createObjectStore(store, { keyPath: spec.keyPath });
      for (const index of spec.indexes) {
        objectStore.createIndex(index.name, index.keyPath, { unique: Boolean(index.unique) });
      }
    }
  }
  // 后续版本示例：if (oldVersion < 2) { ... }
}

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error("当前环境不支持 IndexedDB，无法保存本地数据"));
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, SCHEMA_VERSION);

    request.onupgradeneeded = (event) => {
      upgradeSchema(request.result, event.oldVersion);
    };

    request.onsuccess = () => {
      const db = request.result;
      dbInstance = db;
      db.onversionchange = () => {
        closeDatabase();
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error("无法打开本地数据库"));
    };

    request.onblocked = () => {
      reject(new Error("数据库升级被其他标签页占用，请关闭其他星枢页面后重试"));
    };
  });

  return dbPromise;
}

export function closeDatabase(): void {
  dbInstance?.close();
  dbInstance = null;
  dbPromise = null;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB 请求失败"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("事务执行失败"));
    transaction.onabort = () => reject(transaction.error ?? new Error("事务已中止"));
  });
}

async function storeFor(store: StoreName, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await openDatabase();
  return db.transaction(store, mode).objectStore(store);
}

export async function getAll<T>(store: StoreName): Promise<T[]> {
  return requestToPromise<T[]>((await storeFor(store, "readonly")).getAll());
}

export async function getByKey<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return requestToPromise<T | undefined>((await storeFor(store, "readonly")).get(key));
}

export async function putRecord<T>(store: StoreName, value: T): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(store, "readwrite");
  transaction.objectStore(store).put(value);
  await transactionDone(transaction);
}

export async function deleteRecord(store: StoreName, key: IDBValidKey): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(store, "readwrite");
  transaction.objectStore(store).delete(key);
  await transactionDone(transaction);
}

export interface BulkEntry {
  store: StoreName;
  value: unknown;
}

/** 在一次事务中写入多个 store，保证初始化与导入的原子性。 */
export async function putMany(entries: readonly BulkEntry[]): Promise<void> {
  const db = await openDatabase();
  const touched = [...new Set(entries.map((entry) => entry.store))];
  if (touched.length === 0) return;

  const transaction = db.transaction(touched, "readwrite");
  for (const entry of entries) {
    transaction.objectStore(entry.store).put(entry.value);
  }
  await transactionDone(transaction);
}

/** 清空指定 store（不传则清空全部业务数据，保留 settings 中的初始化标记由调用方决定）。 */
export async function clearRecords(stores: readonly StoreName[] = STORE_NAMES): Promise<void> {
  if (stores.length === 0) return;
  const db = await openDatabase();
  const transaction = db.transaction([...stores], "readwrite");
  for (const store of stores) {
    transaction.objectStore(store).clear();
  }
  await transactionDone(transaction);
}

export async function getStoreCounts(): Promise<StoreStat[]> {
  const db = await openDatabase();
  const transaction = db.transaction([...STORE_NAMES], "readonly");
  const counts = await Promise.all(
    STORE_NAMES.map((store) =>
      requestToPromise<number>(transaction.objectStore(store).count()).then((count) => ({
        store,
        label: STORE_LABELS[store],
        count,
      })),
    ),
  );
  return counts;
}
