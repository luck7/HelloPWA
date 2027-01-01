import { describe, expect, it } from "vitest";
import { STORE_NAMES } from "../domain/models";
import { STORE_SCHEMAS } from "./db";

describe("database schema", () => {
  it("defines every business object store", () => {
    expect(Object.keys(STORE_SCHEMAS).sort()).toEqual([...STORE_NAMES].sort());
  });

  it("uses id as primary key for entity stores and key for settings", () => {
    for (const store of STORE_NAMES) {
      expect(STORE_SCHEMAS[store].keyPath).toBe(store === "settings" ? "key" : "id");
    }
  });

  it("indexes device ownership, status, overpass lookup and task time", () => {
    const indexPaths = (store: (typeof STORE_NAMES)[number]) =>
      STORE_SCHEMAS[store].indexes.map((index) =>
        Array.isArray(index.keyPath) ? index.keyPath.join("+") : index.keyPath,
      );

    expect(indexPaths("devices")).toContain("stationId");
    expect(indexPaths("devices")).toContain("status");
    expect(indexPaths("overpasses")).toContain("satelliteId+stationId");
    expect(indexPaths("tasks")).toContain("overpassId");
    expect(indexPaths("activityLogs")).toContain("createdAt");
  });
});
