import { describe, expect, it } from "vitest";
import type { WordEntry } from "../db/schema";
import {
  cleanSenses,
  entryMatchesQuery,
  flattenDefinitions,
  flattenDefinitionsZh,
  isEnrichable,
  isUnmastered,
  missingZhCount,
  needsTranslation,
  primaryPhonetic,
  sortEntries,
  splitLines,
  summarizeEntries,
} from "./entries";

function makeEntry(partial: Partial<WordEntry> = {}): WordEntry {
  return {
    id: partial.id ?? "entry-1",
    wordbookId: "book-1",
    headword: "apple",
    normalizedHeadword: "apple",
    senses: [],
    enrichStatus: "pending",
    dictSource: null,
    note: "",
    mastery: "new",
    favorite: false,
    reviewCount: 0,
    lastReviewedAt: null,
    source: "manual",
    createdAt: 1000,
    updatedAt: 1000,
    ...partial,
  };
}

describe("sortEntries", () => {
  const entries = [
    makeEntry({ id: "1", headword: "banana", normalizedHeadword: "banana", createdAt: 3 }),
    makeEntry({ id: "2", headword: "Apple", normalizedHeadword: "apple", createdAt: 1 }),
    makeEntry({ id: "3", headword: "cherry", normalizedHeadword: "cherry", createdAt: 2 }),
  ];

  it("sorts alphabetically by normalized headword by default", () => {
    expect(sortEntries(entries, "headword").map((e) => e.id)).toEqual(["2", "1", "3"]);
  });

  it("sorts newest first by createdAt", () => {
    expect(sortEntries(entries, "createdAt").map((e) => e.id)).toEqual(["1", "3", "2"]);
  });

  it("does not mutate the input array", () => {
    const input = [...entries];
    sortEntries(input, "createdAt");
    expect(input.map((e) => e.id)).toEqual(["1", "2", "3"]);
  });
});

describe("entryMatchesQuery", () => {
  const entry = makeEntry({
    headword: "Take Off",
    normalizedHeadword: "take off",
    senses: [
      {
        partOfSpeech: "短语动词",
        phonetic: "",
        definitions: ["起飞", "脱下（衣服）"],
        examples: [],
      },
    ],
  });

  it("matches headword case-insensitively", () => {
    expect(entryMatchesQuery(entry, "TAKE")).toBe(true);
  });

  it("matches phrases with collapsed whitespace", () => {
    expect(entryMatchesQuery(entry, "  take   off ")).toBe(true);
  });

  it("matches definition text", () => {
    expect(entryMatchesQuery(entry, "起飞")).toBe(true);
    expect(entryMatchesQuery(entry, "脱下")).toBe(true);
  });

  it("matches everything for an empty query", () => {
    expect(entryMatchesQuery(entry, "   ")).toBe(true);
  });

  it("does not match unrelated text", () => {
    expect(entryMatchesQuery(entry, "landing")).toBe(false);
  });
});

describe("splitLines", () => {
  it("splits, trims and drops empty lines", () => {
    expect(splitLines(" one \n\ntwo\r\n  three  \n")).toEqual(["one", "two", "three"]);
  });

  it("returns an empty list for blank input", () => {
    expect(splitLines("")).toEqual([]);
    expect(splitLines("\n\n")).toEqual([]);
  });
});

describe("summarizeEntries / isUnmastered", () => {
  it("counts total and unmastered (not yet mastered) entries", () => {
    const entries = [
      makeEntry({ mastery: "new" }),
      makeEntry({ mastery: "mastered" }),
      makeEntry({ mastery: "unknown" }),
    ];
    expect(summarizeEntries(entries)).toEqual({ entryCount: 3, unmasteredCount: 2 });
  });

  it("treats only mastered as mastered", () => {
    expect(isUnmastered(makeEntry({ mastery: "mastered" }))).toBe(false);
    expect(isUnmastered(makeEntry({ mastery: "unknown" }))).toBe(true);
    expect(isUnmastered(makeEntry({ mastery: "new" }))).toBe(true);
  });
});

describe("sense helpers", () => {
  const entry = makeEntry({
    senses: [
      {
        partOfSpeech: "n.",
        phonetic: "/ˈæpl/",
        definitions: ["苹果"],
        examples: ["An apple a day."],
      },
      { partOfSpeech: "v.", phonetic: "", definitions: ["结苹果"], examples: [] },
    ],
  });

  it("flattens definitions across senses", () => {
    expect(flattenDefinitions(entry)).toEqual(["苹果", "结苹果"]);
  });

  it("finds the first non-empty phonetic", () => {
    expect(primaryPhonetic(entry)).toBe("/ˈæpl/");
    expect(primaryPhonetic(makeEntry({ senses: [] }))).toBe("");
  });

  it("is enrichable only when senses are empty and status is not done", () => {
    expect(isEnrichable(makeEntry({ senses: [], enrichStatus: "pending" }))).toBe(true);
    expect(isEnrichable(makeEntry({ senses: [], enrichStatus: "failed" }))).toBe(true);
    expect(isEnrichable(makeEntry({ senses: [], enrichStatus: "not-found" }))).toBe(true);
    expect(isEnrichable(entry)).toBe(false);
    expect(isEnrichable(makeEntry({ senses: [], enrichStatus: "done" }))).toBe(false);
  });

  it("cleanSenses trims fields and drops empty senses", () => {
    expect(
      cleanSenses([
        { partOfSpeech: " ", phonetic: "", definitions: [], examples: [] },
        { partOfSpeech: " n. ", phonetic: " /x/ ", definitions: [" 苹果 ", ""], examples: [] },
      ]),
    ).toEqual([
      {
        partOfSpeech: "n.",
        phonetic: "/x/",
        definitions: ["苹果"],
        definitionsZh: [],
        examples: [],
      },
    ]);
    expect(cleanSenses(undefined)).toEqual([]);
  });
});

describe("Chinese definition helpers", () => {
  const sense = (definitions: string[], definitionsZh?: string[]) => ({
    partOfSpeech: "n.",
    phonetic: "",
    definitions,
    definitionsZh,
    examples: [],
  });

  it("counts definitions without a Chinese translation", () => {
    const entry = makeEntry({ senses: [sense(["apple", "fruit"], ["苹果"])] });
    expect(missingZhCount(entry)).toBe(1);
    expect(needsTranslation(entry)).toBe(true);
  });

  it("treats missing definitionsZh as fully untranslated", () => {
    const entry = makeEntry({ senses: [sense(["apple", "fruit"])] });
    expect(missingZhCount(entry)).toBe(2);
    expect(flattenDefinitionsZh(entry)).toEqual([]);
  });

  it("needs no translation when every definition has Chinese", () => {
    const entry = makeEntry({ senses: [sense(["apple"], ["苹果"])] });
    expect(missingZhCount(entry)).toBe(0);
    expect(needsTranslation(entry)).toBe(false);
    expect(flattenDefinitionsZh(entry)).toEqual(["苹果"]);
  });

  it("cleanSenses keeps trimmed Chinese definitions", () => {
    expect(cleanSenses([sense(["apple"], [" 苹果 "])])).toEqual([
      {
        partOfSpeech: "n.",
        phonetic: "",
        definitions: ["apple"],
        definitionsZh: ["苹果"],
        examples: [],
      },
    ]);
  });
});
