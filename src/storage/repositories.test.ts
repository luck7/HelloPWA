import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DB_NAME, SCHEMA_VERSION, STORE_NAMES } from "../domain/models";

async function loadRepositories() {
  const db = await import("./db");
  const repositories = await import("./repositories");
  return { ...db, ...repositories };
}

let cleanup: (() => void) | undefined;

describe("IndexedDB repositories", () => {
  beforeEach(async () => {
    cleanup?.();
    vi.resetModules();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(DB_NAME);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
    const modules = await loadRepositories();
    cleanup = modules.closeDatabase;
  });

  it("creates all object stores at schema version 1 and seeds coherent data", async () => {
    const { getSetting, getStats, initializeDatabase, openDatabase, satellites } =
      await loadRepositories();
    await initializeDatabase();

    const db = await openDatabase();
    expect(db.version).toBe(SCHEMA_VERSION);
    expect([...db.objectStoreNames].sort()).toEqual([...STORE_NAMES].sort());

    expect(await getSetting("seeded")).toBe("true");
    expect((await satellites.list()).length).toBeGreaterThan(0);

    const stats = await getStats();
    expect(stats).toHaveLength(STORE_NAMES.length);
    expect(stats.find((item) => item.store === "devices")?.count).toBeGreaterThan(0);
  });

  it("persists updates and supports resetting to demo data", async () => {
    const { initializeDatabase, satellites, resetDemoData } = await loadRepositories();
    await initializeDatabase();

    const first = (await satellites.list())[0];
    await satellites.save({ ...first, name: "测试卫星" });
    expect((await satellites.get(first.id))?.name).toBe("测试卫星");

    await resetDemoData();
    expect((await satellites.get(first.id))?.name).toBe(first.name);
  });
});
