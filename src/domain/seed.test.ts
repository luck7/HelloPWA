import { describe, expect, it } from "vitest";
import { DEVICE_STATUSES } from "./models";
import { createSeedData } from "./seed";

describe("seed data", () => {
  const data = createSeedData(Date.UTC(2027, 0, 1, 12, 0, 0));

  it("includes all four device statuses", () => {
    const statuses = new Set(data.devices.map((device) => device.status));
    expect([...statuses].sort()).toEqual([...DEVICE_STATUSES].sort());
  });

  it("references only existing satellites, stations and devices", () => {
    const satelliteIds = new Set(data.satellites.map((s) => s.id));
    const stationIds = new Set(data.stations.map((s) => s.id));
    const deviceIds = new Set(data.devices.map((d) => d.id));

    for (const device of data.devices) expect(stationIds.has(device.stationId)).toBe(true);
    for (const overpass of data.overpasses) {
      expect(satelliteIds.has(overpass.satelliteId)).toBe(true);
      expect(stationIds.has(overpass.stationId)).toBe(true);
      expect(overpass.startTime).toBeLessThan(overpass.endTime);
    }
    for (const template of data.templates) {
      if (template.stationId) expect(stationIds.has(template.stationId)).toBe(true);
      for (const id of template.deviceIds) expect(deviceIds.has(id)).toBe(true);
    }
  });

  it("keeps every task inside an overpass window with same-station devices", () => {
    const devicesById = new Map(data.devices.map((d) => [d.id, d]));

    for (const task of data.tasks) {
      const overpass = data.overpasses.find((o) => o.id === task.overpassId);
      expect(overpass).toBeDefined();
      if (!overpass) continue;

      expect(task.satelliteId).toBe(overpass.satelliteId);
      expect(task.stationId).toBe(overpass.stationId);
      expect(task.startAt).toBeGreaterThanOrEqual(overpass.startTime);
      expect(task.endAt).toBeLessThanOrEqual(overpass.endTime);
      expect(task.deviceIds.length).toBeGreaterThan(0);
      for (const id of task.deviceIds) {
        expect(devicesById.get(id)?.stationId).toBe(task.stationId);
      }
    }
  });

  it("sets initial schema and retention settings", () => {
    const keys = new Set(data.settings.map((setting) => setting.key));
    expect(keys.has("seeded")).toBe(true);
    expect(keys.has("schemaVersion")).toBe(true);
    expect(keys.has("retentionOverpassDays")).toBe(true);
  });
});
