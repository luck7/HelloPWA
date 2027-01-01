import { createId } from "../domain/id";
import {
  cleanSenses,
  entryMatchesQuery,
  sortEntries,
  summarizeEntries,
  type EntrySortMode,
  type EntrySummary,
} from "../domain/entries";
import { collapseWhitespace, normalizeHeadword } from "../domain/text";
import {
  countRecords,
  deleteEntriesByIds,
  deleteRecord,
  deleteWordbookWithEntries,
  getAllByIndex,
  getAllRecords,
  getRecord,
  putRecord,
} from "./database";
import type { Mastery, Sense, Wordbook, WordEntry } from "./schema";

export type { EntrySortMode };

/* ------------------------------ Wordbooks ------------------------------ */

/** Create and store a new (empty) wordbook. Throws when the name is blank. */
export async function createWordbook(name: string, description = ""): Promise<Wordbook> {
  const trimmedName = collapseWhitespace(name);
  if (!trimmedName) {
    throw new Error("单词本名称不能为空");
  }
  const now = Date.now();
  const wordbook: Wordbook = {
    id: createId(),
    name: trimmedName,
    description: description.trim(),
    createdAt: now,
    updatedAt: now,
  };
  await putRecord("wordbooks", wordbook);
  return wordbook;
}

/** Fetch one wordbook by id, or `undefined` when it does not exist. */
export async function getWordbook(id: string): Promise<Wordbook | undefined> {
  return getRecord("wordbooks", id);
}

/** Rename a wordbook (and optionally update its description). */
export async function updateWordbook(
  id: string,
  patch: { name?: string; description?: string },
): Promise<Wordbook> {
  const existing = await getWordbook(id);
  if (!existing) {
    throw new Error("单词本不存在");
  }
  const updated: Wordbook = { ...existing, updatedAt: Date.now() };
  if (patch.name !== undefined) {
    const name = collapseWhitespace(patch.name);
    if (!name) {
      throw new Error("单词本名称不能为空");
    }
    updated.name = name;
  }
  if (patch.description !== undefined) {
    updated.description = patch.description.trim();
  }
  await putRecord("wordbooks", updated);
  return updated;
}

/** List all wordbooks, oldest first. */
export async function listWordbooks(): Promise<Wordbook[]> {
  const wordbooks = await getAllRecords("wordbooks");
  return wordbooks.sort((a, b) => a.createdAt - b.createdAt);
}

/** Number of stored wordbooks. */
export async function countWordbooks(): Promise<number> {
  return countRecords("wordbooks");
}

/** Delete a wordbook together with all of its entries (no orphans). */
export async function deleteWordbook(id: string): Promise<void> {
  await deleteWordbookWithEntries(id);
}

export interface WordbookWithStats extends EntrySummary {
  wordbook: Wordbook;
}

/** List wordbooks (oldest first) with their entry / unmastered counts. */
export async function listWordbooksWithStats(): Promise<WordbookWithStats[]> {
  const [wordbooks, entries] = await Promise.all([listWordbooks(), getAllRecords("entries")]);
  const byWordbook = new Map<string, WordEntry[]>();
  for (const entry of entries) {
    const list = byWordbook.get(entry.wordbookId);
    if (list) {
      list.push(entry);
    } else {
      byWordbook.set(entry.wordbookId, [entry]);
    }
  }
  return wordbooks.map((wordbook) => ({
    wordbook,
    ...summarizeEntries(byWordbook.get(wordbook.id) ?? []),
  }));
}

/* ------------------------------- Entries ------------------------------- */

export interface EntryInput {
  headword: string;
  senses?: Sense[];
  note?: string;
}

/** Build an entry value with normalized headword and default mastery state. */
export function buildEntry(
  wordbookId: string,
  headword: string,
  source: WordEntry["source"] = "manual",
): WordEntry {
  const now = Date.now();
  const display = collapseWhitespace(headword);
  return {
    id: createId(),
    wordbookId,
    headword: display,
    normalizedHeadword: normalizeHeadword(display),
    senses: [],
    enrichStatus: "pending",
    dictSource: null,
    note: "",
    mastery: "new",
    favorite: false,
    reviewCount: 0,
    lastReviewedAt: null,
    source,
    createdAt: now,
    updatedAt: now,
  };
}

async function findDuplicate(
  wordbookId: string,
  normalizedHeadword: string,
  excludeEntryId?: string,
): Promise<WordEntry | undefined> {
  const sameHeadword = await getAllByIndex("entries", "by-normalizedHeadword", normalizedHeadword);
  return sameHeadword.find(
    (entry) => entry.wordbookId === wordbookId && entry.id !== excludeEntryId,
  );
}

/**
 * Add an entry to a wordbook manually. Throws when the wordbook is missing,
 * the headword is blank, or the same word already exists in that wordbook.
 */
export async function createEntry(wordbookId: string, input: EntryInput): Promise<WordEntry> {
  const wordbook = await getWordbook(wordbookId);
  if (!wordbook) {
    throw new Error("单词本不存在");
  }
  const headword = collapseWhitespace(input.headword);
  if (!headword) {
    throw new Error("单词或词组不能为空");
  }
  const normalized = normalizeHeadword(headword);
  if (await findDuplicate(wordbookId, normalized)) {
    throw new Error(`该单词本中已存在「${headword}」`);
  }
  const senses = cleanSenses(input.senses);
  const entry: WordEntry = {
    ...buildEntry(wordbookId, headword),
    senses,
    // Manually supplied content counts as filled; keep it safe from enrichment.
    enrichStatus: senses.length > 0 ? "done" : "pending",
    note: (input.note ?? "").trim(),
  };
  await putRecord("entries", entry);
  return entry;
}

/** Fetch one entry by id, or `undefined` when it does not exist. */
export async function getEntry(id: string): Promise<WordEntry | undefined> {
  return getRecord("entries", id);
}

/**
 * Edit an entry's content fields. Changing the headword re-normalizes it and
 * is rejected when it would duplicate another entry in the same wordbook.
 */
export async function updateEntry(id: string, patch: Partial<EntryInput>): Promise<WordEntry> {
  const existing = await getEntry(id);
  if (!existing) {
    throw new Error("词条不存在");
  }
  const updated: WordEntry = { ...existing, updatedAt: Date.now() };

  if (patch.headword !== undefined) {
    const headword = collapseWhitespace(patch.headword);
    if (!headword) {
      throw new Error("单词或词组不能为空");
    }
    const normalized = normalizeHeadword(headword);
    if (await findDuplicate(existing.wordbookId, normalized, id)) {
      throw new Error(`该单词本中已存在「${headword}」`);
    }
    updated.headword = headword;
    updated.normalizedHeadword = normalized;
  }
  if (patch.senses !== undefined) {
    updated.senses = cleanSenses(patch.senses);
    // Editing senses: a non-empty result is user-filled (mark done so
    // enrichment never overwrites it); clearing them reopens enrichment.
    updated.enrichStatus = updated.senses.length > 0 ? "done" : "pending";
  }
  if (patch.note !== undefined) {
    updated.note = patch.note.trim();
  }

  await putRecord("entries", updated);
  return updated;
}

/** Delete a single entry. */
export async function deleteEntry(id: string): Promise<void> {
  await deleteRecord("entries", id);
}

/** Delete several entries in one transaction (duplicates are ignored). */
export async function deleteEntries(ids: readonly string[]): Promise<void> {
  await deleteEntriesByIds([...new Set(ids)]);
}

/**
 * Set an entry's mastery （熟记/陌生/未学习） and record the review: bumps
 * reviewCount and stamps lastReviewedAt. Favorite and content are untouched.
 */
export async function setEntryMastery(id: string, mastery: Mastery): Promise<WordEntry> {
  const existing = await getEntry(id);
  if (!existing) {
    throw new Error("词条不存在");
  }
  const updated: WordEntry = {
    ...existing,
    mastery,
    reviewCount: (existing.reviewCount ?? 0) + 1,
    lastReviewedAt: Date.now(),
    updatedAt: Date.now(),
  };
  await putRecord("entries", updated);
  return updated;
}

/** Set (or toggle) an entry's independent favorite mark. */
export async function setEntryFavorite(id: string, favorite: boolean): Promise<WordEntry> {
  const existing = await getEntry(id);
  if (!existing) {
    throw new Error("词条不存在");
  }
  const updated: WordEntry = {
    ...existing,
    favorite,
    updatedAt: Date.now(),
  };
  await putRecord("entries", updated);
  return updated;
}

/**
 * List entries of one wordbook via the `by-wordbookId` index.
 * Default order is alphabetical by headword; pass `"createdAt"` for newest first.
 */
export async function listEntriesByWordbook(
  wordbookId: string,
  sort: EntrySortMode = "headword",
): Promise<WordEntry[]> {
  const entries = await getAllByIndex("entries", "by-wordbookId", wordbookId);
  return sortEntries(entries, sort);
}

/** Search entries of one wordbook by headword or definition text. */
export async function searchEntries(
  wordbookId: string,
  query: string,
  sort: EntrySortMode = "headword",
): Promise<WordEntry[]> {
  const entries = await listEntriesByWordbook(wordbookId, sort);
  return entries.filter((entry) => entryMatchesQuery(entry, query));
}
