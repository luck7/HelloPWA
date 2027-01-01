import type { Sense, WordEntry } from "../db/schema";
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
  entry: Pick<WordEntry, "headword" | "normalizedHeadword" | "senses">,
  query: string,
): boolean {
  const normalizedQuery = normalizeHeadword(query);
  if (!normalizedQuery) {
    return true;
  }
  if (entry.normalizedHeadword.includes(normalizedQuery)) {
    return true;
  }
  return entry.senses.some((sense) =>
    sense.definitions.some((definition) => normalizeHeadword(definition).includes(normalizedQuery)),
  );
}

/** All definitions of an entry flattened across its senses (display/search). */
export function flattenDefinitions(entry: Pick<WordEntry, "senses">): string[] {
  return entry.senses.flatMap((sense) => sense.definitions);
}

/** First non-empty phonetic across senses (usually only the first sense has one). */
export function primaryPhonetic(entry: Pick<WordEntry, "senses">): string {
  for (const sense of entry.senses) {
    if (sense.phonetic) {
      return sense.phonetic;
    }
  }
  return "";
}

/**
 * Whether dictionary enrichment may fill this entry: it must have no senses
 * yet (so user-entered content is never overwritten) and not be marked done.
 */
export function isEnrichable(entry: Pick<WordEntry, "senses" | "enrichStatus">): boolean {
  return entry.senses.length === 0 && entry.enrichStatus !== "done";
}

/** Trim sense fields and drop senses that carry no information at all. */
export function cleanSenses(senses: readonly Sense[] | undefined): Sense[] {
  if (!senses) {
    return [];
  }
  const cleaned: Sense[] = [];
  for (const sense of senses) {
    const partOfSpeech = sense.partOfSpeech.trim();
    const phonetic = sense.phonetic.trim();
    const definitions = sense.definitions.map((line) => line.trim()).filter(Boolean);
    const examples = sense.examples.map((line) => line.trim()).filter(Boolean);
    if (!partOfSpeech && !phonetic && definitions.length === 0 && examples.length === 0) {
      continue;
    }
    cleaned.push({ partOfSpeech, phonetic, definitions, examples });
  }
  return cleaned;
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
