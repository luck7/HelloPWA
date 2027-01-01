import type { WordEntry } from "../db/schema";
import { normalizeHeadword } from "./text";

/** Supported entry list orderings (M1). */
export type EntrySortMode = "headword" | "createdAt";

/** An entry counts as 未熟记 until the user marks it 熟记 (mastered). */
export function isUnmastered(entry: Pick<WordEntry, "mastery">): boolean {
  return entry.mastery !== "mastered";
}

/** Return a sorted copy of `entries` (the input array is left untouched). */
export function sortEntries(entries: readonly WordEntry[], mode: EntrySortMode): WordEntry[] {
  const sorted = [...entries];
  if (mode === "createdAt") {
    sorted.sort(
      (a, b) =>
        b.createdAt - a.createdAt || a.normalizedHeadword.localeCompare(b.normalizedHeadword),
    );
  } else {
    sorted.sort((a, b) => a.normalizedHeadword.localeCompare(b.normalizedHeadword));
  }
  return sorted;
}

/**
 * Search predicate for the entry list: matches when the query (normalized
 * like a headword) appears in the headword or in any definition. An empty
 * query matches everything.
 */
export function entryMatchesQuery(
  entry: Pick<WordEntry, "headword" | "normalizedHeadword" | "definitions">,
  query: string,
): boolean {
  const normalizedQuery = normalizeHeadword(query);
  if (!normalizedQuery) {
    return true;
  }
  if (entry.normalizedHeadword.includes(normalizedQuery)) {
    return true;
  }
  return entry.definitions.some((definition) =>
    normalizeHeadword(definition).includes(normalizedQuery),
  );
}

/** Split a multiline textarea value into trimmed, non-empty lines. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export interface EntrySummary {
  entryCount: number;
  /** 未熟记数：尚未标记为「熟记」的词条数。 */
  unmasteredCount: number;
}

/** Aggregate counts shown on a wordbook card. */
export function summarizeEntries(entries: readonly WordEntry[]): EntrySummary {
  let unmasteredCount = 0;
  for (const entry of entries) {
    if (isUnmastered(entry)) {
      unmasteredCount += 1;
    }
  }
  return { entryCount: entries.length, unmasteredCount };
}
