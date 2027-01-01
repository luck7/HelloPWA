import { describe, expect, it } from "vitest";
import { collapseWhitespace, normalizeHeadword, parseWordList } from "./text";

describe("collapseWhitespace", () => {
  it("trims ends and collapses internal runs", () => {
    expect(collapseWhitespace("  hello \t  world  ")).toBe("hello world");
  });

  it("returns empty string for blank input", () => {
    expect(collapseWhitespace("   ")).toBe("");
    expect(collapseWhitespace("")).toBe("");
  });
});

describe("normalizeHeadword", () => {
  it("lower-cases and normalizes whitespace", () => {
    expect(normalizeHeadword("  Hello   World ")).toBe("hello world");
  });

  it("treats words differing only by case/spacing as equal", () => {
    expect(normalizeHeadword("Apple")).toBe(normalizeHeadword(" apple "));
  });
});

describe("parseWordList", () => {
  it("splits one word per line and trims", () => {
    expect(parseWordList("apple\n banana \ncherry")).toEqual(["apple", "banana", "cherry"]);
  });

  it("handles CRLF and CR line endings", () => {
    expect(parseWordList("one\r\ntwo\rthree")).toEqual(["one", "two", "three"]);
  });

  it("drops blank lines and # comment lines", () => {
    expect(parseWordList("# vocab list\n\napple\n  \n# end")).toEqual(["apple"]);
  });

  it("de-duplicates case-insensitively, keeping the first spelling", () => {
    expect(parseWordList("Apple\napple\nAPPLE\nBanana")).toEqual(["Apple", "Banana"]);
  });

  it("keeps multi-word phrases with single spaces", () => {
    expect(parseWordList("hot   dog\nice cream")).toEqual(["hot dog", "ice cream"]);
  });

  it("returns an empty list for empty text", () => {
    expect(parseWordList("")).toEqual([]);
    expect(parseWordList("\n\n# only comments\n")).toEqual([]);
  });
});
