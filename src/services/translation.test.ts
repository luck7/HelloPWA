import { describe, expect, it } from "vitest";
import { parseGoogleTranslateResponse, parseMyMemoryResponse } from "./translation";

describe("parseMyMemoryResponse", () => {
  it("extracts the translated text on status 200", () => {
    expect(
      parseMyMemoryResponse({
        responseStatus: 200,
        responseData: { translatedText: "起飞" },
      }),
    ).toBe("起飞");
  });

  it("accepts a string status", () => {
    expect(
      parseMyMemoryResponse({ responseStatus: "200", responseData: { translatedText: "苹果" } }),
    ).toBe("苹果");
  });

  it("rejects quota warnings and non-200 statuses", () => {
    expect(
      parseMyMemoryResponse({
        responseStatus: 200,
        responseData: {
          translatedText: "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS",
        },
      }),
    ).toBeNull();
    expect(
      parseMyMemoryResponse({ responseStatus: 403, responseData: { translatedText: "x" } }),
    ).toBeNull();
    expect(parseMyMemoryResponse(null)).toBeNull();
    expect(parseMyMemoryResponse({ responseStatus: 200, responseData: {} })).toBeNull();
  });
});

describe("parseGoogleTranslateResponse", () => {
  it("joins translated segments in order", () => {
    const payload = [
      [
        ["起飞", "take off", null, null, 10],
        ["离开", "leave", null, null, 3],
      ],
      null,
      "en",
    ];
    expect(parseGoogleTranslateResponse(payload)).toBe("起飞离开");
  });

  it("returns null for malformed payloads", () => {
    expect(parseGoogleTranslateResponse(null)).toBeNull();
    expect(parseGoogleTranslateResponse([])).toBeNull();
    expect(parseGoogleTranslateResponse([null])).toBeNull();
    expect(parseGoogleTranslateResponse([[[]]])).toBeNull();
  });
});
