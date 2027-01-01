import { describe, expect, it } from "vitest";
import { DEVICE_STATUS_LABELS } from "../domain/models";
import { deviceStatusBadge, escapeHtml } from "./ui";

describe("UI helpers", () => {
  it("escapes HTML special characters", () => {
    expect(escapeHtml("<img src=\"x\" onerror='alert(1)'>&")).toBe(
      "&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt;&amp;",
    );
  });

  it("renders device status badges with labels and status attributes", () => {
    const html = deviceStatusBadge("maintenance");
    expect(html).toContain('data-device-status="maintenance"');
    expect(html).toContain(DEVICE_STATUS_LABELS.maintenance);
  });
});
