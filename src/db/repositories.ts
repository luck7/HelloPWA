import { createId } from "../domain/id";
import { normalizeHeadword } from "../domain/text";
import {
  countRecords,
  deleteRecord,
  getAllByIndex,
  getAllRecords,
  getRecord,
  putRecord,
} from "./database";
import type { Wordbook, WordEntry } from "./schema";

/** Create and store a new (empty) wordbook. */
export async function createWordbook(name: string, description = ""): Promise<Wordbook> {
  const now = Date.now();
  const wordbook: Wordbook = {
    id: createId(),
    name: name.trim(),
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

/** List all wordbooks, oldest first. */
export async function listWordbooks(): Promise<Wordbook[]> {
  const wordbooks = await getAllRecords("wordbooks");
  return wordbooks.sort((a, b) => a.createdAt - b.createdAt);
}

/** Number of stored wordbooks. */
export async function countWordbooks(): Promise<number> {
  return countRecords("wordbooks");
}

/** Delete a wordbook record (its entries are removed by the caller in M1). */
export async function deleteWordbook(id: string): Promise<void> {
  await deleteRecord("wordbooks", id);
}

/** Build an entry value with normalized headword and default mastery state. */
export function buildEntry(
  wordbookId: string,
  headword: string,
  source: WordEntry["source"] = "manual",
): WordEntry {
  const now = Date.now();
  const display = headword.trim();
  return {
    id: createId(),
    wordbookId,
    headword: display,
    normalizedHeadword: normalizeHeadword(display),
    phonetic: "",
    partOfSpeech: "",
    definitions: [],
    examples: [],
    mastery: "new",
    favorite: false,
    source,
    createdAt: now,
    updatedAt: now,
  };
}

/** List entries of one wordbook via the `by-wordbookId` index, A–Z by headword. */
export async function listEntriesByWordbook(wordbookId: string): Promise<WordEntry[]> {
  const entries = await getAllByIndex("entries", "by-wordbookId", wordbookId);
  return entries.sort((a, b) => a.normalizedHeadword.localeCompare(b.normalizedHeadword));
}
