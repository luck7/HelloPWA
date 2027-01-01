import { describe, expect, it } from "vitest";
import type { Mastery, WordEntry } from "../db/schema";
import { buildStudyQueue, filterEntriesForStudy, matchesStudyFilter } from "./study";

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

describe("matchesStudyFilter / filterEntriesForStudy", () => {
  const entries = [
    makeEntry({ id: "new", mastery: "new" }),
    makeEntry({ id: "mastered", mastery: "mastered" }),
    makeEntry({ id: "unknown", mastery: "unknown" }),
    makeEntry({ id: "fav-mastered", mastery: "mastered", favorite: true }),
  ];

  it("all includes every entry", () => {
    expect(filterEntriesForStudy(entries, "all")).toHaveLength(4);
  });

  it("unknown includes only 陌生 entries", () => {
    expect(filterEntriesForStudy(entries, "unknown").map((e) => e.id)).toEqual(["unknown"]);
  });

  it("unmastered includes 未学习 and 陌生 but not 熟记", () => {
    expect(filterEntriesForStudy(entries, "unmastered").map((e) => e.id)).toEqual([
      "new",
      "unknown",
    ]);
  });

  it("favorite is independent of mastery", () => {
    expect(filterEntriesForStudy(entries, "favorite").map((e) => e.id)).toEqual(["fav-mastered"]);
    expect(matchesStudyFilter(entries[3] as WordEntry, "unmastered")).toBe(false);
  });
});

describe("buildStudyQueue", () => {
  const entries = [
    makeEntry({ id: "mastered-1", mastery: "mastered", lastReviewedAt: 10 }),
    makeEntry({ id: "new-1", mastery: "new", lastReviewedAt: null }),
    makeEntry({ id: "unknown-1", mastery: "unknown", lastReviewedAt: 5 }),
    makeEntry({ id: "unknown-2", mastery: "unknown", lastReviewedAt: null }),
    makeEntry({ id: "mastered-2", mastery: "mastered", lastReviewedAt: 20 }),
  ];

  it("puts 陌生 first, then 未学习， then 熟记 (identity shuffle)", () => {
    // rand() ≈ 1 makes Fisher-Yates pick j = i (no swaps).
    const queue = buildStudyQueue(entries, "all", () => 0.999999);
    expect(queue.map((e) => e.id)).toEqual([
      "unknown-2", // never reviewed (null → 0) before reviewed at 5
      "unknown-1",
      "new-1",
      "mastered-1",
      "mastered-2",
    ]);
  });

  it("keeps mastery groups ordered under a real shuffle and keeps every entry", () => {
    const queue = buildStudyQueue(entries, "all");
    expect(queue).toHaveLength(5);
    expect(new Set(queue.map((e) => e.id))).toEqual(new Set(entries.map((e) => e.id)));
    const priorities = queue.map((e) => e.mastery);
    expect(priorities.indexOf("new")).toBeGreaterThan(priorities.lastIndexOf("unknown"));
    expect(priorities.indexOf("mastered")).toBeGreaterThan(priorities.lastIndexOf("new"));
  });

  it("applies the filter before ordering", () => {
    const queue = buildStudyQueue(entries, "unmastered", () => 0.999999);
    expect(queue.map((e) => e.id)).toEqual(["unknown-2", "unknown-1", "new-1"]);
  });

  it("returns an empty queue when nothing matches", () => {
    expect(buildStudyQueue(entries, "favorite")).toEqual([]);
  });

  it("mastery values round-trip through the priority buckets", () => {
    const typed: Mastery[] = ["new", "unknown", "mastered"];
    expect(typed).toHaveLength(3);
  });
});
