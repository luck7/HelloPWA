import { createSeedData, toBulkEntries } from "../domain/seed";
import type {
  ActivityLog,
  Device,
  DeviceTask,
  DeviceTemplate,
  GroundStation,
  Overpass,
  Satellite,
  SettingRecord,
  StoreName,
  StoreStat,
} from "../domain/models";
import {
  clearRecords,
  deleteRecord,
  getAll,
  getByKey,
  getStoreCounts,
  openDatabase,
  putMany,
  putRecord,
  type BulkEntry,
} from "./db";

export interface Repository<T> {
  list(): Promise<T[]>;
  get(id: string): Promise<T | undefined>;
  save(value: T): Promise<void>;
  remove(id: string): Promise<void>;
}

function createRepository<T>(store: StoreName): Repository<T> {
  return {
    list: () => getAll<T>(store),
    get: (id: string) => getByKey<T>(store, id),
    save: (value: T) => putRecord(store, value),
    remove: (id: string) => deleteRecord(store, id),
  };
}

export const satellites = createRepository<Satellite>("satellites");
export const stations = createRepository<GroundStation>("stations");
export const devices = createRepository<Device>("devices");
export const overpasses = createRepository<Overpass>("overpasses");
export const tasks = createRepository<DeviceTask>("tasks");
export const templates = createRepository<DeviceTemplate>("templates");
export const activityLogs = createRepository<ActivityLog>("activityLogs");

export async function getSetting(key: string): Promise<string | undefined> {
  const record = await getByKey<SettingRecord>("settings", key);
  return record?.value;
}

export async function saveSetting(key: string, value: string): Promise<void> {
  await putRecord<SettingRecord>("settings", { key, value, updatedAt: Date.now() });
}

export function getStats(): Promise<StoreStat[]> {
  return getStoreCounts();
}

let initPromise: Promise<void> | null = null;

/** 首次打开数据库时写入自洽的演示数据；后续启动保留本地数据。 */
export function initializeDatabase(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await openDatabase();
      const seeded = await getSetting("seeded");
      if (seeded === "true") return;

      const data = createSeedData();
      await putMany(toBulkEntries(data) as BulkEntry[]);
    })().catch((error: unknown) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

/** 清除全部本地业务数据并重新载入演示数据（M4 的恢复演示数据入口将复用）。 */
export async function resetDemoData(): Promise<void> {
  await clearRecords();
  const data = createSeedData();
  await putMany(toBulkEntries(data) as BulkEntry[]);
}
