import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeVocabDatabase, deleteVocabDatabase, getRecord, putRecord } from "../db/database";
import { buildEntry, createEntry, createWordbook, getEntry } from "../db/repositories";
import { DB_NAME, type Sense } from "../db/schema";
import type { DictionaryProvider, LookupResult } from "./dictionary";
import type { TranslationProvider } from "./translation";
import {
  enrichAndTranslateWordbook,
  enrichEntries,
  enrichWordbook,
  selectEnrichTargets,
  selectTranslationTargets,
  translateEntries,
} from "./enrichment";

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
  vi.restoreAllMocks();
});

const APPLE_SENSES: Sense[] = [
  {
    partOfSpeech: "noun",
    phonetic: "/ˈæp.əl/",
    definitions: ["A sweet fruit."],
    definitionsZh: [],
    examples: ["An apple a day."],
  },
];

function fakeProvider(
  id: string,
  handler: (headword: string) => LookupResult | Promise<LookupResult>,
): DictionaryProvider & { lookup: ReturnType<typeof vi.fn> } {
  return {
    id,
    label: id,
    lookup: vi.fn(async (headword: string) => handler(headword)),
  };
}

describe("enrichEntries", () => {
  it("fills senses from a provider, records source and caches the result", async () => {
    const book = await createWordbook("补全本");
    const entry = await createEntry(book.id, { headword: "apple" });
    const provider = fakeProvider("fake", () => ({
      status: "found",
      senses: APPLE_SENSES,
      sourceUrl: "https://example.test/apple",
    }));

    const summary = await enrichEntries([entry], {
      providers: [provider],
      delayMs: 0,
      translationProviders: [],
    });
    expect(summary).toMatchObject({ done: 1, cached: 0, notFound: 0, failed: 0, skipped: 0 });
    expect(provider.lookup).toHaveBeenCalledTimes(1);

    const updated = await getEntry(entry.id);
    expect(updated?.senses).toEqual(APPLE_SENSES);
    expect(updated?.enrichStatus).toBe("done");
    expect(updated?.dictSource).toMatchObject({
      provider: "fake",
      url: "https://example.test/apple",
    });
    expect(typeof updated?.dictSource?.fetchedAt).toBe("number");

    const cache = await getRecord("dictCache", "apple");
    expect(cache?.headword).toBe("apple");
    expect(cache?.payload).toMatchObject({ provider: "fake", senses: APPLE_SENSES });
  });

  it("replays from dictCache on a second run without calling the provider", async () => {
    const book = await createWordbook("补全本");
    const first = await createEntry(book.id, { headword: "apple" });
    const provider = fakeProvider("fake", () => ({ status: "found", senses: APPLE_SENSES }));
    // Delay between the two entries comes from the provider only on first run.
    await enrichEntries([first], { providers: [provider], delayMs: 0, translationProviders: [] });

    const secondBook = await createWordbook("另一本");
    const second = await createEntry(secondBook.id, { headword: "Apple" });
    const summary = await enrichEntries([second], {
      providers: [provider],
      delayMs: 0,
      translationProviders: [],
    });

    expect(summary.cached).toBe(1);
    expect(provider.lookup).toHaveBeenCalledTimes(1);
    expect((await getEntry(second.id))?.senses).toEqual(APPLE_SENSES);
  });

  it("marks not-found and failed without touching user data", async () => {
    const book = await createWordbook("补全本");
    const missing = await createEntry(book.id, { headword: "zzzz" });
    const boom = await createEntry(book.id, { headword: "boom" });
    // Give boom user data that enrichment must preserve.
    const boomEntry = { ...(await getEntry(boom.id))!, note: "我的笔记", favorite: true };
    await putRecord("entries", boomEntry);

    const provider = fakeProvider("fake", (word) =>
      word === "zzzz" ? { status: "not-found" } : { status: "error", message: "HTTP 500" },
    );
    const summary = await enrichEntries([missing, boomEntry], {
      providers: [provider],
      delayMs: 0,
      translationProviders: [],
    });
    expect(summary).toMatchObject({ notFound: 1, failed: 1 });

    expect((await getEntry(missing.id))?.enrichStatus).toBe("not-found");
    const preserved = await getEntry(boom.id);
    expect(preserved?.enrichStatus).toBe("failed");
    expect(preserved?.senses).toEqual([]);
    expect(preserved?.note).toBe("我的笔记");
    expect(preserved?.favorite).toBe(true);
  });

  it("falls back to the next provider when the first does not find the word", async () => {
    const book = await createWordbook("补全本");
    const entry = await createEntry(book.id, { headword: "take off" });
    const first = fakeProvider("first", () => ({ status: "not-found" }));
    const second = fakeProvider("second", () => ({ status: "found", senses: APPLE_SENSES }));

    const summary = await enrichEntries([entry], {
      providers: [first, second],
      delayMs: 0,
      translationProviders: [],
    });
    expect(summary.done).toBe(1);
    expect((await getEntry(entry.id))?.dictSource?.provider).toBe("second");
  });

  it("never overwrites entries that already have senses", async () => {
    const book = await createWordbook("补全本");
    const entry = await createEntry(book.id, {
      headword: "apple",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["苹果"], examples: [] }],
    });
    const provider = fakeProvider("fake", () => ({ status: "found", senses: APPLE_SENSES }));

    const summary = await enrichEntries([entry], {
      providers: [provider],
      delayMs: 0,
      translationProviders: [],
    });
    expect(summary.skipped).toBe(1);
    expect(provider.lookup).not.toHaveBeenCalled();
    expect((await getEntry(entry.id))?.senses[0]?.definitions).toEqual(["苹果"]);
  });

  it("does nothing while offline", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis.navigator, "onLine");
    Object.defineProperty(globalThis.navigator, "onLine", { value: false, configurable: true });
    try {
      const book = await createWordbook("补全本");
      const entry = await createEntry(book.id, { headword: "apple" });
      const provider = fakeProvider("fake", () => ({ status: "found", senses: APPLE_SENSES }));

      const summary = await enrichEntries([entry], {
        providers: [provider],
        delayMs: 0,
        translationProviders: [],
      });
      expect(summary).toMatchObject({ done: 0, skipped: 1 });
      expect(provider.lookup).not.toHaveBeenCalled();
      expect((await getEntry(entry.id))?.enrichStatus).toBe("pending");
    } finally {
      if (original) {
        Object.defineProperty(globalThis.navigator, "onLine", original);
      } else {
        delete (globalThis.navigator as { onLine?: boolean }).onLine;
      }
    }
  });

  it("reports progress per entry", async () => {
    const book = await createWordbook("补全本");
    const a = await createEntry(book.id, { headword: "one" });
    const b = await createEntry(book.id, { headword: "two" });
    const provider = fakeProvider("fake", () => ({ status: "found", senses: APPLE_SENSES }));
    const onProgress = vi.fn();

    await enrichEntries([a, b], {
      providers: [provider],
      delayMs: 0,
      translationProviders: [],
      onProgress,
    });
    expect(onProgress).toHaveBeenCalledTimes(2);
    expect(onProgress.mock.calls.at(-1)).toEqual([2, 2]);
  });
});

describe("enrichWordbook targeting", () => {
  it("selects pending+failed by default and not-found on retry mode", async () => {
    const book = await createWordbook("补全本");
    const pending = await createEntry(book.id, { headword: "pending" });
    const notFound = await createEntry(book.id, { headword: "ghost" });
    const withSenses = await buildEntry(book.id, "filled");
    withSenses.senses = APPLE_SENSES;
    withSenses.enrichStatus = "done";
    await putRecord("entries", withSenses);
    const notFoundEntry = { ...notFound, enrichStatus: "not-found" as const };
    await putRecord("entries", notFoundEntry);

    const all = [pending, notFoundEntry, withSenses];
    expect(selectEnrichTargets(all, "pending").map((e) => e.headword)).toEqual(["pending"]);
    expect(selectEnrichTargets(all, "retry-not-found").map((e) => e.headword)).toEqual(["ghost"]);

    const provider = fakeProvider("fake", () => ({ status: "found", senses: APPLE_SENSES }));
    const summary = await enrichWordbook(book.id, "pending", {
      providers: [provider],
      delayMs: 0,
      translationProviders: [],
    });
    expect(summary.done).toBe(1);
    expect(provider.lookup).toHaveBeenCalledTimes(1);
    expect(provider.lookup.mock.calls[0]?.[0]).toBe("pending");
  });
});

describe("Chinese definition completion", () => {
  function fakeTranslator(
    handler: (text: string) => string | null,
  ): TranslationProvider & { translate: ReturnType<typeof vi.fn> } {
    return {
      id: "fake-zh",
      label: "fake-zh",
      translate: vi.fn(async (text: string) => handler(text)),
    };
  }

  it("enrichment fills Chinese definitions together with English senses", async () => {
    const book = await createWordbook("中文补全本");
    const entry = await createEntry(book.id, { headword: "apple" });
    const provider = fakeProvider("fake", () => ({ status: "found", senses: APPLE_SENSES }));
    const translator = fakeTranslator((text) => `中文:${text}`);

    const summary = await enrichEntries([entry], {
      providers: [provider],
      translationProviders: [translator],
      delayMs: 0,
    });
    expect(summary.done).toBe(1);

    const updated = await getEntry(entry.id);
    expect(updated?.senses[0]?.definitionsZh).toEqual(["中文:A sweet fruit."]);
    const cache = await getRecord("dictCache", "apple");
    expect(cache?.payload).toMatchObject({ senses: [{ definitionsZh: ["中文:A sweet fruit."] }] });
  });

  it("translateEntries fills only missing lines and keeps existing translations", async () => {
    const book = await createWordbook("中文补全本");
    const entry = await createEntry(book.id, {
      headword: "apple",
      senses: [
        {
          partOfSpeech: "noun",
          phonetic: "/ˈæp.əl/",
          definitions: ["A sweet fruit.", "The tree."],
          definitionsZh: ["已有翻译"],
          examples: [],
        },
      ],
    });
    const translator = fakeTranslator((text) => `译:${text}`);

    const summary = await translateEntries([entry], {
      translationProviders: [translator],
      delayMs: 0,
    });
    expect(summary).toMatchObject({ translatedEntries: 1, translatedLines: 1, failedLines: 0 });
    expect(translator.translate).toHaveBeenCalledTimes(1);
    expect(translator.translate).toHaveBeenCalledWith("The tree.", expect.anything());

    const updated = await getEntry(entry.id);
    expect(updated?.senses[0]?.definitionsZh).toEqual(["已有翻译", "译:The tree."]);
  });

  it("selectTranslationTargets picks entries with missing Chinese definitions", async () => {
    const book = await createWordbook("中文补全本");
    const missing = await createEntry(book.id, {
      headword: "apple",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["A fruit."], examples: [] }],
    });
    const complete = await createEntry(book.id, {
      headword: "banana",
      senses: [
        {
          partOfSpeech: "n.",
          phonetic: "",
          definitions: ["A banana."],
          definitionsZh: ["香蕉"],
          examples: [],
        },
      ],
    });
    const bare = await createEntry(book.id, { headword: "cherry" });

    expect(selectTranslationTargets([missing, complete, bare]).map((e) => e.id)).toEqual([
      missing.id,
    ]);
  });

  it("counts failed lines when every translation provider fails", async () => {
    const book = await createWordbook("中文补全本");
    const entry = await createEntry(book.id, {
      headword: "apple",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["A fruit."], examples: [] }],
    });
    const translator = fakeTranslator(() => null);

    const summary = await translateEntries([entry], {
      translationProviders: [translator],
      delayMs: 0,
    });
    expect(summary).toMatchObject({ translatedEntries: 0, translatedLines: 0, failedLines: 1 });
    expect((await getEntry(entry.id))?.senses[0]?.definitionsZh ?? []).toEqual([]);
  });

  it("falls back to the next translation provider", async () => {
    const book = await createWordbook("中文补全本");
    const entry = await createEntry(book.id, {
      headword: "apple",
      senses: [{ partOfSpeech: "n.", phonetic: "", definitions: ["A fruit."], examples: [] }],
    });
    const failing = fakeTranslator(() => null);
    const working = fakeTranslator(() => "苹果");

    const summary = await translateEntries([entry], {
      translationProviders: [failing, working],
      delayMs: 0,
    });
    expect(summary.translatedLines).toBe(1);
    expect((await getEntry(entry.id))?.senses[0]?.definitionsZh).toEqual(["苹果"]);
  });
});

describe("enrichAndTranslateWordbook (merged run)", () => {
  it("enriches pending entries and translates existing English-only entries in one run", async () => {
    const book = await createWordbook("合并本");
    // Pending: no senses yet -> dictionary fills English + translation fills Chinese.
    const pending = await createEntry(book.id, { headword: "apple" });
    // English-only: senses exist, Chinese missing -> translation fills it.
    const englishOnly = await createEntry(book.id, {
      headword: "banana",
      senses: [
        {
          partOfSpeech: "noun",
          phonetic: "/bəˈnɑː.nə/",
          definitions: ["A long yellow fruit."],
          examples: [],
        },
      ],
    });

    const provider = fakeProvider("fake", () => ({ status: "found", senses: APPLE_SENSES }));
    const translator = {
      id: "fake-zh",
      label: "fake-zh",
      translate: vi.fn(async (text: string) => `译:${text}`),
    };

    const { enrich, translate } = await enrichAndTranslateWordbook(book.id, {
      providers: [provider],
      translationProviders: [translator],
      delayMs: 0,
    });

    expect(enrich.done).toBe(1);
    expect(translate.translatedEntries).toBe(1);
    // Only banana's line is counted here; apple's Chinese was filled during
    // the enrich phase itself.
    expect(translate.translatedLines).toBe(1);

    const apple = await getEntry(pending.id);
    expect(apple?.enrichStatus).toBe("done");
    expect(apple?.senses[0]?.definitionsZh).toEqual(["译:A sweet fruit."]);

    const banana = await getEntry(englishOnly.id);
    expect(banana?.senses[0]?.definitionsZh).toEqual(["译:A long yellow fruit."]);
    // English senses untouched by the translation phase.
    expect(banana?.senses[0]?.definitions).toEqual(["A long yellow fruit."]);
  });
});
