import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeVocabDatabase,
  deleteVocabDatabase,
  getAllByIndex,
  getAllRecords,
} from "../db/database";
import { createEntry, createWordbook, getEntry, listEntriesByWordbook } from "../db/repositories";
import { DB_NAME } from "../db/schema";
import { executeImport } from "./importer";

// Node has no IndexedDB; point the global at the in-memory implementation.
globalThis.indexedDB = new FakeIDBFactory() as unknown as IDBFactory;

async function resetDefaultDatabase(): Promise<void> {
  await closeVocabDatabase();
  await deleteVocabDatabase(DB_NAME);
}

beforeEach(async () => {
  await resetDefaultDatabase();
});

afterEach(async () => {
  await resetDefaultDatabase();
});

describe("executeImport", () => {
  it("adds new words as import-sourced entries and records the job", async () => {
    const book = await createWordbook("导入本");
    const progress = vi.fn();

    const result = await executeImport({
      wordbookId: book.id,
      sourceType: "paste",
      fileName: "",
      candidates: ["apple", "take off", "banana"],
      invalidCount: 2,
      overwrite: false,
      onProgress: progress,
    });

    expect(result.imported).toBe(3);
    expect(result.overwritten).toBe(0);
    expect(result.skippedDuplicates).toBe(0);
    expect(result.job).toMatchObject({
      wordbookId: book.id,
      sourceType: "paste",
      fileName: "",
      total: 3,
      imported: 3,
      overwritten: 0,
      skipped: 0,
      invalidCount: 2,
      status: "done",
    });

    const entries = await listEntriesByWordbook(book.id);
    expect(entries.map((e) => e.headword)).toEqual(["apple", "banana", "take off"]);
    expect(entries.every((e) => e.source === "import")).toBe(true);
    expect(progress).toHaveBeenCalled();
    expect(progress.mock.calls.at(-1)).toEqual([3, 3]);

    const jobs = await getAllRecords("importJobs");
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.status).toBe("done");
  });

  it("skips words already in the wordbook by default", async () => {
    const book = await createWordbook("导入本");
    await createEntry(book.id, {
      headword: "Apple",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["苹果"], examples: [] }],
    });

    const result = await executeImport({
      wordbookId: book.id,
      sourceType: "file",
      fileName: "words.txt",
      candidates: ["apple", "banana"],
      invalidCount: 0,
      overwrite: false,
    });

    expect(result.imported).toBe(1);
    expect(result.skippedDuplicates).toBe(1);
    const entries = await listEntriesByWordbook(book.id);
    expect(entries).toHaveLength(2);
    expect(entries.find((e) => e.normalizedHeadword === "apple")?.headword).toBe("Apple");
  });

  it("overwrites only the spelling of existing entries, keeping their data", async () => {
    const book = await createWordbook("导入本");
    const existing = await createEntry(book.id, {
      headword: "apple",
      senses: [{ partOfSpeech: "n.", phonetic: "/ˈæpl/", definitions: ["苹果"], examples: [] }],
    });

    const result = await executeImport({
      wordbookId: book.id,
      sourceType: "drag",
      fileName: "words.csv",
      candidates: ["Apple", "banana"],
      invalidCount: 0,
      overwrite: true,
    });

    expect(result.imported).toBe(1);
    expect(result.overwritten).toBe(1);
    expect(result.skippedDuplicates).toBe(0);

    const updated = await getEntry(existing.id);
    expect(updated?.headword).toBe("Apple");
    expect(updated?.senses).toEqual([
      {
        partOfSpeech: "n.",
        phonetic: "/ˈæpl/",
        definitions: ["苹果"],
        definitionsZh: [],
        examples: [],
      },
    ]);
    expect(await getAllByIndex("entries", "by-wordbookId", book.id)).toHaveLength(2);
  });

  it("rejects when the target wordbook does not exist", async () => {
    await expect(
      executeImport({
        wordbookId: "missing-book",
        sourceType: "paste",
        fileName: "",
        candidates: ["apple"],
        invalidCount: 0,
        overwrite: false,
      }),
    ).rejects.toThrow("导入目标单词本不存在");
    expect(await getAllRecords("importJobs")).toEqual([]);
  });

  it("imports a large candidate list across batches", async () => {
    const book = await createWordbook("大文件本");
    const candidates = Array.from({ length: 250 }, (_, i) => `word${i}`);

    const result = await executeImport({
      wordbookId: book.id,
      sourceType: "file",
      fileName: "big.txt",
      candidates,
      invalidCount: 0,
      overwrite: false,
    });

    expect(result.imported).toBe(250);
    expect(await listEntriesByWordbook(book.id)).toHaveLength(250);
  });
});
