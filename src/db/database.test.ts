import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  closeVocabDatabase,
  countRecords,
  deleteVocabDatabase,
  getAllRecords,
  getRecord,
  openVocabDatabase,
  putRecord,
} from "./database";
import {
  buildEntry,
  countWordbooks,
  createWordbook,
  deleteWordbook,
  getWordbook,
  listEntriesByWordbook,
  listWordbooks,
} from "./repositories";
import { DB_NAME, STORE_NAMES } from "./schema";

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

describe("openVocabDatabase", () => {
  it("creates all stores on first open", async () => {
    const db = await openVocabDatabase();
    for (const storeName of STORE_NAMES) {
      expect(db.objectStoreNames.contains(storeName)).toBe(true);
    }
  });
});

describe("record helpers", () => {
  it("round-trips a wordbook through put/get/count", async () => {
    const wordbook = await createWordbook("四级词汇", "CET-4");
    expect(await getWordbook(wordbook.id)).toEqual(wordbook);
    expect(await countWordbooks()).toBe(1);
    expect(await listWordbooks()).toEqual([wordbook]);
  });

  it("returns undefined for a missing key", async () => {
    expect(await getRecord("wordbooks", "no-such-id")).toBeUndefined();
  });

  it("deleteRecord removes the record", async () => {
    const wordbook = await createWordbook("临时单词本");
    await deleteWordbook(wordbook.id);
    expect(await getWordbook(wordbook.id)).toBeUndefined();
    expect(await countRecords("wordbooks")).toBe(0);
  });

  it("lists entries of a wordbook via the by-wordbookId index", async () => {
    const bookA = await createWordbook("A 本");
    const bookB = await createWordbook("B 本");

    await putRecord("entries", buildEntry(bookA.id, "banana"));
    await putRecord("entries", buildEntry(bookA.id, "Apple"));
    await putRecord("entries", buildEntry(bookB.id, "cherry"));

    const entriesA = await listEntriesByWordbook(bookA.id);
    expect(entriesA.map((entry) => entry.headword)).toEqual(["Apple", "banana"]);
    expect(entriesA.every((entry) => entry.mastery === "new")).toBe(true);

    const all = await getAllRecords("entries");
    expect(all).toHaveLength(3);
  });
});

describe("schema upgrade", () => {
  it("preserves data when the database version increases", async () => {
    const name = "easy-vocab-upgrade-test";

    const dbV1 = await openVocabDatabase({ name, version: 1 });
    await new Promise<void>((resolve, reject) => {
      const transaction = dbV1.transaction("wordbooks", "readwrite");
      transaction.objectStore("wordbooks").put({
        id: "book-1",
        name: "升级测试",
        description: "",
        createdAt: 1,
        updatedAt: 1,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    await closeVocabDatabase({ name, version: 1 });

    const dbV2 = await openVocabDatabase({ name, version: 2 });
    expect(dbV2.objectStoreNames.contains("wordbooks")).toBe(true);
    const record = await new Promise<unknown>((resolve, reject) => {
      const request = dbV2
        .transaction("wordbooks", "readonly")
        .objectStore("wordbooks")
        .get("book-1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    expect(record).toMatchObject({ id: "book-1", name: "升级测试" });

    await closeVocabDatabase({ name, version: 2 });
    await deleteVocabDatabase(name);
  });

  it("backfills the v2 note field on existing entries", async () => {
    const name = "easy-vocab-note-test";

    const dbV1 = await openVocabDatabase({ name, version: 1 });
    await new Promise<void>((resolve, reject) => {
      const transaction = dbV1.transaction("entries", "readwrite");
      transaction.objectStore("entries").put({
        id: "entry-1",
        wordbookId: "book-1",
        headword: "apple",
        normalizedHeadword: "apple",
        phonetic: "",
        partOfSpeech: "",
        definitions: [],
        examples: [],
        mastery: "new",
        favorite: false,
        source: "manual",
        createdAt: 1,
        updatedAt: 1,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    await closeVocabDatabase({ name, version: 1 });

    const dbV2 = await openVocabDatabase({ name, version: 2 });
    const record = (await new Promise<unknown>((resolve, reject) => {
      const request = dbV2.transaction("entries", "readonly").objectStore("entries").get("entry-1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })) as { headword: string; note?: unknown };
    expect(record.headword).toBe("apple");
    expect(record.note).toBe("");

    await closeVocabDatabase({ name, version: 2 });
    await deleteVocabDatabase(name);
  });

  it("backfills the v3 import job fields", async () => {
    const name = "easy-vocab-job-test";

    const dbV2 = await openVocabDatabase({ name, version: 2 });
    await new Promise<void>((resolve, reject) => {
      const transaction = dbV2.transaction("importJobs", "readwrite");
      transaction.objectStore("importJobs").put({
        id: "job-1",
        wordbookId: "book-1",
        fileName: "words.txt",
        total: 3,
        imported: 3,
        skipped: 0,
        status: "done",
        errorMessage: "",
        createdAt: 1,
        updatedAt: 1,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    await closeVocabDatabase({ name, version: 2 });

    const dbV3 = await openVocabDatabase({ name, version: 3 });
    const record = (await new Promise<unknown>((resolve, reject) => {
      const request = dbV3
        .transaction("importJobs", "readonly")
        .objectStore("importJobs")
        .get("job-1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })) as Record<string, unknown>;
    expect(record).toMatchObject({
      sourceType: "file",
      overwritten: 0,
      invalidCount: 0,
      imported: 3,
    });

    await closeVocabDatabase({ name, version: 3 });
    await deleteVocabDatabase(name);
  });

  it("migrates flat entry fields to senses at v4", async () => {
    const name = "easy-vocab-senses-test";

    const dbV3 = await openVocabDatabase({ name, version: 3 });
    await new Promise<void>((resolve, reject) => {
      const transaction = dbV3.transaction("entries", "readwrite");
      const store = transaction.objectStore("entries");
      store.put({
        id: "entry-filled",
        wordbookId: "book-1",
        headword: "apple",
        normalizedHeadword: "apple",
        phonetic: "/ˈæpl/",
        partOfSpeech: "n.",
        definitions: ["苹果"],
        examples: ["An apple a day."],
        note: "",
        mastery: "new",
        favorite: false,
        source: "manual",
        createdAt: 1,
        updatedAt: 1,
      });
      store.put({
        id: "entry-empty",
        wordbookId: "book-1",
        headword: "banana",
        normalizedHeadword: "banana",
        phonetic: "",
        partOfSpeech: "",
        definitions: [],
        examples: [],
        note: "n",
        mastery: "unknown",
        favorite: true,
        source: "import",
        createdAt: 2,
        updatedAt: 2,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    await closeVocabDatabase({ name, version: 3 });

    const dbV4 = await openVocabDatabase({ name, version: 4 });
    const readEntry = (id: string) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = dbV4.transaction("entries", "readonly").objectStore("entries").get(id);
        request.onsuccess = () => resolve(request.result as Record<string, unknown>);
        request.onerror = () => reject(request.error);
      });

    const filled = await readEntry("entry-filled");
    expect(filled.senses).toEqual([
      {
        partOfSpeech: "n.",
        phonetic: "/ˈæpl/",
        definitions: ["苹果"],
        examples: ["An apple a day."],
      },
    ]);
    expect(filled.enrichStatus).toBe("done");
    expect(filled.dictSource).toBeNull();
    expect(filled.phonetic).toBeUndefined();
    expect(filled.definitions).toBeUndefined();

    const empty = await readEntry("entry-empty");
    expect(empty.senses).toEqual([]);
    expect(empty.enrichStatus).toBe("pending");
    expect(empty.note).toBe("n");
    expect(empty.favorite).toBe(true);

    await closeVocabDatabase({ name, version: 4 });
    await deleteVocabDatabase(name);
  });

  it("backfills definitionsZh at v5 on entries and cached senses", async () => {
    const name = "easy-vocab-zh-test";

    const dbV4 = await openVocabDatabase({ name, version: 4 });
    await new Promise<void>((resolve, reject) => {
      const entriesTx = dbV4.transaction("entries", "readwrite");
      entriesTx.objectStore("entries").put({
        id: "entry-1",
        wordbookId: "book-1",
        headword: "apple",
        normalizedHeadword: "apple",
        senses: [
          { partOfSpeech: "n.", phonetic: "/ˈæpl/", definitions: ["A fruit."], examples: [] },
        ],
        enrichStatus: "done",
        dictSource: null,
        note: "",
        mastery: "new",
        favorite: false,
        source: "manual",
        createdAt: 1,
        updatedAt: 1,
      });
      const cacheTx = dbV4.transaction("dictCache", "readwrite");
      cacheTx.objectStore("dictCache").put({
        key: "apple",
        headword: "apple",
        payload: {
          provider: "fake",
          senses: [
            { partOfSpeech: "n.", phonetic: "/ˈæpl/", definitions: ["A fruit."], examples: [] },
          ],
        },
        fetchedAt: 5,
      });
      entriesTx.oncomplete = () => {
        cacheTx.oncomplete = () => resolve();
        cacheTx.onerror = () => reject(cacheTx.error);
      };
      entriesTx.onerror = () => reject(entriesTx.error);
    });
    await closeVocabDatabase({ name, version: 4 });

    const dbV5 = await openVocabDatabase({ name, version: 5 });
    const readEntry = () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const request = dbV5
          .transaction("entries", "readonly")
          .objectStore("entries")
          .get("entry-1");
        request.onsuccess = () => resolve(request.result as Record<string, unknown>);
        request.onerror = () => reject(request.error);
      });
    const entry = await readEntry();
    expect(entry.senses).toEqual([
      {
        partOfSpeech: "n.",
        phonetic: "/ˈæpl/",
        definitions: ["A fruit."],
        definitionsZh: [],
        examples: [],
      },
    ]);

    const cache = (await new Promise<unknown>((resolve, reject) => {
      const request = dbV5
        .transaction("dictCache", "readonly")
        .objectStore("dictCache")
        .get("apple");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })) as { payload: { senses: Array<Record<string, unknown>> } };
    expect(cache.payload.senses[0]?.definitionsZh).toEqual([]);

    await closeVocabDatabase({ name, version: 5 });
    await deleteVocabDatabase(name);
  });

  it("backfills review fields at v6", async () => {
    const name = "easy-vocab-review-test";

    const dbV5 = await openVocabDatabase({ name, version: 5 });
    await new Promise<void>((resolve, reject) => {
      const transaction = dbV5.transaction("entries", "readwrite");
      transaction.objectStore("entries").put({
        id: "entry-1",
        wordbookId: "book-1",
        headword: "apple",
        normalizedHeadword: "apple",
        senses: [],
        enrichStatus: "pending",
        dictSource: null,
        note: "",
        mastery: "unknown",
        favorite: true,
        source: "import",
        createdAt: 1,
        updatedAt: 1,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    await closeVocabDatabase({ name, version: 5 });

    const dbV6 = await openVocabDatabase({ name, version: 6 });
    const record = (await new Promise<unknown>((resolve, reject) => {
      const request = dbV6.transaction("entries", "readonly").objectStore("entries").get("entry-1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    })) as Record<string, unknown>;
    expect(record.reviewCount).toBe(0);
    expect(record.lastReviewedAt).toBeNull();
    expect(record.mastery).toBe("unknown");
    expect(record.favorite).toBe(true);

    await closeVocabDatabase({ name, version: 6 });
    await deleteVocabDatabase(name);
  });
});
