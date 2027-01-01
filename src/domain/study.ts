import type { Mastery, WordEntry } from "../db/schema";

/** Study queue filters (M4). */
export type StudyFilter = "all" | "unknown" | "unmastered" | "favorite";

export const STUDY_FILTERS: readonly StudyFilter[] = ["all", "unknown", "unmastered", "favorite"];

export const STUDY_FILTER_LABEL: Record<StudyFilter, string> = {
  all: "全部",
  unknown: "陌生",
  unmastered: "未熟记",
  favorite: "收藏",
};

/** Whether an entry belongs to the given study filter. */
export function matchesStudyFilter(entry: WordEntry, filter: StudyFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "unknown":
      return entry.mastery === "unknown";
    case "unmastered":
      return entry.mastery !== "mastered";
    case "favorite":
      return entry.favorite;
  }
}

/** Entries of a wordbook matching the filter (input order preserved). */
export function filterEntriesForStudy(
  entries: readonly WordEntry[],
  filter: StudyFilter,
): WordEntry[] {
  return entries.filter((entry) => matchesStudyFilter(entry, filter));
}

/** Queue priority: 陌生 first, then 未学习， then 熟记. */
const MASTERY_PRIORITY: Record<Mastery, number> = {
  unknown: 0,
  new: 1,
  mastered: 2,
};

function shuffle<T>(items: T[], rand: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = result[i] as T;
    result[i] = result[j] as T;
    result[j] = tmp;
  }
  return result;
}

/**
 * Build a study queue with the lightweight review strategy: 陌生 words come
 * first, then 未学习， then 熟记； within each group words reviewed longest
 * ago (or never) come first, mixed with a shuffle. `rand` is injectable for
 * deterministic tests.
 */
export function buildStudyQueue(
  entries: readonly WordEntry[],
  filter: StudyFilter,
  rand: () => number = Math.random,
): WordEntry[] {
  const buckets = new Map<number, WordEntry[]>();
  for (const entry of filterEntriesForStudy(entries, filter)) {
    const priority = MASTERY_PRIORITY[entry.mastery];
    const bucket = buckets.get(priority);
    if (bucket) {
      bucket.push(entry);
    } else {
      buckets.set(priority, [entry]);
    }
  }

  const queue: WordEntry[] = [];
  for (const priority of [...buckets.keys()].sort((a, b) => a - b)) {
    const bucket = buckets.get(priority) as WordEntry[];
    bucket.sort((a, b) => (a.lastReviewedAt ?? 0) - (b.lastReviewedAt ?? 0));
    queue.push(...shuffle(bucket, rand));
  }
  return queue;
}
