import { describe, expect, it } from "vitest";
import { DEFAULT_ROUTE } from "../domain/models";
import { parseHash, routeHref } from "./router";

describe("hash router", () => {
  it("parses known routes", () => {
    expect(parseHash("#/overview")).toBe("overview");
    expect(parseHash("#/devices")).toBe("devices");
    expect(parseHash("#/data")).toBe("data");
  });

  it("tolerates trailing slashes and query strings", () => {
    expect(parseHash("#/tasks/?filter=planned")).toBe("tasks");
    expect(parseHash("#/stations/")).toBe("stations");
  });

  it("falls back to the overview route for empty or unknown hashes", () => {
    expect(parseHash("")).toBe(DEFAULT_ROUTE);
    expect(parseHash("#/unknown")).toBe(DEFAULT_ROUTE);
  });

  it("produces hash hrefs", () => {
    expect(routeHref("overpasses")).toBe("#/overpasses");
  });
});
