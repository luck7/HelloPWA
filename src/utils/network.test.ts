import { describe, expect, it } from "vitest";
import { getConnectionStatus, getConnectionStatusLabel } from "./network";

describe("network status", () => {
  it("maps browser connectivity to a status", () => {
    expect(getConnectionStatus(true)).toBe("online");
    expect(getConnectionStatus(false)).toBe("offline");
  });

  it("provides labels for the interface", () => {
    expect(getConnectionStatusLabel(getConnectionStatus(true))).toBe("在线");
    expect(getConnectionStatusLabel(getConnectionStatus(false))).toBe("离线");
  });
});
