import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeVocabDatabase, deleteVocabDatabase, getAllRecords, putRecord } from "./database";
import {
  buildEntry,
  countWordbooks,
  createEntry,
  createWordbook,
  deleteEntries,
  deleteEntry,
  deleteWordbook,
  ensureSystemWordbooks,
  getEntry,
  getWordbook,
  listEntriesByWordbook,
  listEntriesForBook,
  listWordbooksWithStats,
  searchEntries,
  setEntryFavorite,
  setEntryMastery,
  updateEntry,
  updateWordbook,
} from "./repositories";
import { DB_NAME } from "./schema";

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

describe("wordbook CRUD", () => {
  it("rejects a blank wordbook name", async () => {
    await expect(createWordbook("   ")).rejects.toThrow("单词本名称不能为空");
  });

  it("renames a wordbook and updates its description", async () => {
    const book = await createWordbook("旧名字");
    const updated = await updateWordbook(book.id, { name: " 新名字 ", description: " 说明 " });
    expect(updated.name).toBe("新名字");
    expect(updated.description).toBe("说明");
    expect(updated.createdAt).toBe(book.createdAt);
    expect(await getWordbook(book.id)).toEqual(updated);
  });

  it("rejects renaming a missing wordbook or to a blank name", async () => {
    await expect(updateWordbook("missing", { name: "x" })).rejects.toThrow("单词本不存在");
    const book = await createWordbook("单词本");
    await expect(updateWordbook(book.id, { name: " " })).rejects.toThrow("单词本名称不能为空");
  });

  it("deletes a wordbook together with its entries, leaving no orphans", async () => {
    const bookA = await createWordbook("A 本");
    const bookB = await createWordbook("B 本");
    await createEntry(bookA.id, { headword: "apple" });
    await createEntry(bookA.id, { headword: "banana" });
    await createEntry(bookB.id, { headword: "cherry" });

    await deleteWordbook(bookA.id);

    expect(await getWordbook(bookA.id)).toBeUndefined();
    expect(await listEntriesByWordbook(bookA.id)).toEqual([]);
    expect((await listEntriesByWordbook(bookB.id)).map((e) => e.headword)).toEqual(["cherry"]);
    expect(await getAllRecords("entries")).toHaveLength(1);
    expect(await countWordbooks()).toBe(1);
  });

  it("reports entry and unmastered counts per wordbook", async () => {
    const book = await createWordbook("统计本");
    await createEntry(book.id, { headword: "apple" });
    const mastered = buildEntry(book.id, "banana");
    mastered.mastery = "mastered";
    await putRecord("entries", mastered);
    const unknown = buildEntry(book.id, "cherry");
    unknown.mastery = "unknown";
    await putRecord("entries", unknown);

    const [stats] = await listWordbooksWithStats();
    expect(stats.wordbook.id).toBe(book.id);
    expect(stats.entryCount).toBe(3);
    expect(stats.unmasteredCount).toBe(2);
  });
});

describe("entry CRUD", () => {
  it("creates an entry with trimmed fields", async () => {
    const book = await createWordbook("词条本");
    const entry = await createEntry(book.id, {
      headword: "  take   off ",
      senses: [
        {
          partOfSpeech: " 短语动词 ",
          phonetic: " /teɪk ɒf/ ",
          definitions: [" 起飞 ", ""],
          examples: ["The plane took off."],
        },
      ],
      note: " 易错点 ",
    });
    expect(entry.headword).toBe("take off");
    expect(entry.normalizedHeadword).toBe("take off");
    expect(entry.senses).toEqual([
      {
        partOfSpeech: "短语动词",
        phonetic: "/teɪk ɒf/",
        definitions: ["起飞"],
        definitionsZh: [],
        examples: ["The plane took off."],
      },
    ]);
    expect(entry.enrichStatus).toBe("done");
    expect(entry.note).toBe("易错点");
    expect(entry.mastery).toBe("new");
    expect(entry.favorite).toBe(false);
    expect(await getEntry(entry.id)).toEqual(entry);
  });

  it("rejects blank headwords, duplicates and missing wordbooks", async () => {
    const book = await createWordbook("词条本");
    await expect(createEntry(book.id, { headword: "  " })).rejects.toThrow("单词或词组不能为空");
    await createEntry(book.id, { headword: "Apple" });
    await expect(createEntry(book.id, { headword: " apple " })).rejects.toThrow("已存在");
    await expect(createEntry("missing-book", { headword: "x" })).rejects.toThrow("单词本不存在");
  });

  it("allows the same headword in different wordbooks", async () => {
    const bookA = await createWordbook("A 本");
    const bookB = await createWordbook("B 本");
    await createEntry(bookA.id, { headword: "apple" });
    const inB = await createEntry(bookB.id, { headword: "apple" });
    expect(inB.headword).toBe("apple");
  });

  it("edits fields and renormalizes the headword on rename", async () => {
    const book = await createWordbook("词条本");
    const entry = await createEntry(book.id, {
      headword: "apple",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["苹果"], examples: [] }],
    });
    const updated = await updateEntry(entry.id, {
      headword: " Green  Apple ",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["青苹果"], examples: [] }],
      note: "颜色相关的联想",
    });
    expect(updated.headword).toBe("Green Apple");
    expect(updated.normalizedHeadword).toBe("green apple");
    expect(updated.senses[0]?.definitions).toEqual(["青苹果"]);
    expect(updated.note).toBe("颜色相关的联想");
    expect(updated.createdAt).toBe(entry.createdAt);
  });

  it("rejects renaming an entry onto itself or another entry", async () => {
    const book = await createWordbook("词条本");
    const first = await createEntry(book.id, { headword: "apple" });
    const second = await createEntry(book.id, { headword: "banana" });

    // Renaming to its own normalized form (different case) is allowed.
    const renamed = await updateEntry(first.id, { headword: "Apple" });
    expect(renamed.headword).toBe("Apple");

    await expect(updateEntry(second.id, { headword: "APPLE" })).rejects.toThrow("已存在");
    await expect(updateEntry("missing", { headword: "x" })).rejects.toThrow("词条不存在");
  });

  it("deletes single and multiple entries", async () => {
    const book = await createWordbook("词条本");
    const a = await createEntry(book.id, { headword: "apple" });
    const b = await createEntry(book.id, { headword: "banana" });
    const c = await createEntry(book.id, { headword: "cherry" });

    await deleteEntry(a.id);
    expect(await getEntry(a.id)).toBeUndefined();

    await deleteEntries([b.id, c.id, b.id]);
    expect(await listEntriesByWordbook(book.id)).toEqual([]);
  });

  it("searches by headword and by definition text", async () => {
    const book = await createWordbook("词条本");
    await createEntry(book.id, {
      headword: "take off",
      senses: [{ partOfSpeech: "短语动词", phonetic: "", definitions: ["起飞"], examples: [] }],
    });
    await createEntry(book.id, {
      headword: "apple",
      senses: [
        { partOfSpeech: "n.", phonetic: "", definitions: ["苹果", "苹果公司"], examples: [] },
      ],
    });
    await createEntry(book.id, {
      headword: "banana",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["香蕉"], examples: [] }],
    });

    expect((await searchEntries(book.id, "TAKE")).map((e) => e.headword)).toEqual(["take off"]);
    expect((await searchEntries(book.id, "苹果")).map((e) => e.headword)).toEqual(["apple"]);
    expect(await searchEntries(book.id, "不存在的词")).toEqual([]);
    expect(await searchEntries(book.id, "")).toHaveLength(3);
  });

  it("lists entries alphabetically by default and newest-first on request", async () => {
    const book = await createWordbook("词条本");
    await createEntry(book.id, { headword: "banana" });
    await createEntry(book.id, { headword: "apple" });

    expect((await listEntriesByWordbook(book.id)).map((e) => e.headword)).toEqual([
      "apple",
      "banana",
    ]);
    const byCreated = await listEntriesByWordbook(book.id, "createdAt");
    expect(byCreated[0]?.headword).toBe("apple");
  });
});

describe("mastery & favorite (M4)", () => {
  it("setEntryMastery records review count and time, preserving content", async () => {
    const book = await createWordbook("学习本");
    const entry = await createEntry(book.id, {
      headword: "apple",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["苹果"], examples: [] }],
      note: "笔记",
    });

    const mastered = await setEntryMastery(entry.id, "mastered");
    expect(mastered.mastery).toBe("mastered");
    expect(mastered.reviewCount).toBe(1);
    expect(typeof mastered.lastReviewedAt).toBe("number");
    expect(mastered.senses[0]?.definitions).toEqual(["苹果"]);
    expect(mastered.note).toBe("笔记");
    expect(mastered.favorite).toBe(false);

    const unknown = await setEntryMastery(entry.id, "unknown");
    expect(unknown.mastery).toBe("unknown");
    expect(unknown.reviewCount).toBe(2);
  });

  it("setEntryMastery updates the wordbook unmastered count", async () => {
    const book = await createWordbook("学习本");
    const entry = await createEntry(book.id, { headword: "apple" });
    await createEntry(book.id, { headword: "banana" });

    let [stats] = await listWordbooksWithStats();
    expect(stats?.unmasteredCount).toBe(2);

    await setEntryMastery(entry.id, "mastered");
    [stats] = await listWordbooksWithStats();
    expect(stats?.unmasteredCount).toBe(1);
    expect(stats?.entryCount).toBe(2);
  });

  it("setEntryFavorite toggles independently of mastery", async () => {
    const book = await createWordbook("学习本");
    const entry = await createEntry(book.id, { headword: "apple" });
    await setEntryMastery(entry.id, "unknown");

    const favorited = await setEntryFavorite(entry.id, true);
    expect(favorited.favorite).toBe(true);
    expect(favorited.mastery).toBe("unknown");

    const unfavorited = await setEntryFavorite(entry.id, false);
    expect(unfavorited.favorite).toBe(false);
    expect(unfavorited.mastery).toBe("unknown");
  });

  it("rejects marking a missing entry", async () => {
    await expect(setEntryMastery("missing", "mastered")).rejects.toThrow("词条不存在");
    await expect(setEntryFavorite("missing", true)).rejects.toThrow("词条不存在");
  });
});

describe("system wordbooks （收藏 / 熟记 / 陌生）", () => {
  it("creates the three default books exactly once", async () => {
    const first = await ensureSystemWordbooks();
    expect(first.map((book) => book.name).sort()).toEqual(["收藏", "熟记", "陌生"]);
    expect(new Set(first.map((book) => book.systemKind))).toEqual(
      new Set(["favorite", "mastered", "unknown"]),
    );

    const second = await ensureSystemWordbooks();
    expect(second).toHaveLength(3);
    expect(await countWordbooks()).toBe(3);
  });

  it("refuses to delete a system wordbook", async () => {
    const [favoriteBook] = await ensureSystemWordbooks();
    await expect(deleteWordbook(favoriteBook!.id)).rejects.toThrow("系统单词本不可删除");
    expect(await getWordbook(favoriteBook!.id)).toBeDefined();
  });

  it("collects favorited / mastered / unknown entries across ordinary books", async () => {
    const systems = await ensureSystemWordbooks();
    const byKind = new Map(systems.map((book) => [book.systemKind, book]));
    const real = await createWordbook("普通本");

    const apple = await createEntry(real.id, { headword: "apple" });
    await setEntryFavorite(apple.id, true);
    const banana = await createEntry(real.id, { headword: "banana" });
    await setEntryMastery(banana.id, "mastered");
    const cherry = await createEntry(real.id, { headword: "cherry" });
    await setEntryMastery(cherry.id, "unknown");
    await createEntry(real.id, { headword: "date" });

    const heads = async (kind: "favorite" | "mastered" | "unknown") =>
      (await listEntriesForBook(byKind.get(kind)!)).map((entry) => entry.headword);
    expect(await heads("favorite")).toEqual(["apple"]);
    expect(await heads("mastered")).toEqual(["banana"]);
    expect(await heads("unknown")).toEqual(["cherry"]);

    // Unfavoriting removes the word from the collection again.
    await setEntryFavorite(apple.id, false);
    expect(await heads("favorite")).toEqual([]);
  });

  it("reports collection counts in wordbook stats", async () => {
    await ensureSystemWordbooks();
    const real = await createWordbook("统计本");
    const favorite = await createEntry(real.id, { headword: "apple" });
    await setEntryFavorite(favorite.id, true);
    const mastered = await createEntry(real.id, { headword: "banana" });
    await setEntryMastery(mastered.id, "mastered");
    const unknown = await createEntry(real.id, { headword: "cherry" });
    await setEntryMastery(unknown.id, "unknown");

    const stats = await listWordbooksWithStats();
    const systemStats = new Map(
      stats
        .filter((item) => item.wordbook.systemKind)
        .map((item) => [item.wordbook.systemKind, item]),
    );
    expect(systemStats.get("favorite")?.entryCount).toBe(1);
    expect(systemStats.get("favorite")?.unmasteredCount).toBe(1);
    expect(systemStats.get("mastered")?.entryCount).toBe(1);
    expect(systemStats.get("mastered")?.unmasteredCount).toBe(0);
    expect(systemStats.get("unknown")?.entryCount).toBe(1);
    expect(systemStats.get("unknown")?.unmasteredCount).toBe(1);
    // The ordinary book keeps its own stored-book counts.
    const realStats = stats.find((item) => item.wordbook.id === real.id);
    expect(realStats?.entryCount).toBe(3);
  });
});
