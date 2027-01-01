import { describe, expect, it } from "vitest";
import { buildImportPlan } from "./import";
import { MAX_HEADWORD_LENGTH, parseImportText, parseWordList } from "./text";

describe("parseImportText", () => {
  it("strips a UTF-8 BOM from the first line", () => {
    const parsed = parseImportText("\uFEFFapple\nbanana");
    expect(parsed.candidates).toEqual(["apple", "banana"]);
    expect(parsed.invalidLines).toEqual([]);
  });

  it("handles CRLF/CR, blank lines and comment lines", () => {
    const parsed = parseImportText("# 注释\r\napple\r\n\r\nbanana\rcherry\n");
    expect(parsed.candidates).toEqual(["apple", "banana", "cherry"]);
    expect(parsed.ignoredLines).toBe(3);
  });

  it("keeps multi-word phrases with single spaces", () => {
    expect(parseImportText("take   off\nice\tcream").candidates).toEqual(["take off", "ice cream"]);
  });

  it("counts duplicates within the text and keeps the first spelling", () => {
    const parsed = parseImportText("Apple\napple\nAPPLE\nbanana\nBanana");
    expect(parsed.candidates).toEqual(["Apple", "banana"]);
    expect(parsed.duplicateWithinText).toBe(3);
  });

  it("reports over-long lines as invalid with line numbers", () => {
    const longWord = "a".repeat(MAX_HEADWORD_LENGTH + 1);
    const parsed = parseImportText(`apple\n${longWord}\nbanana`);
    expect(parsed.candidates).toEqual(["apple", "banana"]);
    expect(parsed.invalidLines).toHaveLength(1);
    expect(parsed.invalidLines[0]).toMatchObject({
      lineNumber: 2,
      reason: expect.stringContaining("超过最大长度"),
    });
    expect(parsed.invalidLines[0]?.raw).toBe(longWord);
  });

  it("accepts a line exactly at the maximum length", () => {
    const exactWord = "a".repeat(MAX_HEADWORD_LENGTH);
    expect(parseImportText(exactWord).candidates).toEqual([exactWord]);
  });

  it("reports lines containing control characters as invalid", () => {
    const parsed = parseImportText("apple\nbad\u0007word\nbanana");
    expect(parsed.candidates).toEqual(["apple", "banana"]);
    expect(parsed.invalidLines).toEqual([
      expect.objectContaining({ lineNumber: 2, reason: "包含异常字符" }),
    ]);
  });

  it("keeps Chinese words and phrases", () => {
    expect(parseImportText("苹果\ntake off\nice cream").candidates).toEqual([
      "苹果",
      "take off",
      "ice cream",
    ]);
  });

  it("parseWordList still returns only the candidates", () => {
    expect(parseWordList("\uFEFFApple\napple\nbanana")).toEqual(["Apple", "banana"]);
  });
});

describe("buildImportPlan", () => {
  const existing = new Set(["apple", "banana"]);

  it("classifies new vs duplicate words (skip strategy)", () => {
    const plan = buildImportPlan(["apple", "cherry", "BANANA", "date"], existing, false);
    expect(plan.newWords).toEqual(["cherry", "date"]);
    expect(plan.duplicateWords).toEqual(["apple", "BANANA"]);
    expect(plan.overwriteWords).toEqual([]);
  });

  it("classifies duplicates as overwrites when overwrite is enabled", () => {
    const plan = buildImportPlan(["apple", "cherry"], existing, true);
    expect(plan.newWords).toEqual(["cherry"]);
    expect(plan.duplicateWords).toEqual([]);
    expect(plan.overwriteWords).toEqual(["apple"]);
  });

  it("handles an empty wordbook", () => {
    const plan = buildImportPlan(["apple"], new Set(), false);
    expect(plan.newWords).toEqual(["apple"]);
    expect(plan.duplicateWords).toEqual([]);
  });
});
