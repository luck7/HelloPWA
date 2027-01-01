import { getAllByIndex, getRecord, putRecord } from "../db/database";
import type { DictCacheEntry, DictSourceInfo, EnrichStatus, Sense, WordEntry } from "../db/schema";
import { isEnrichable, needsTranslation, senseDefinitionsZh } from "../domain/entries";
import { DEFAULT_PROVIDERS, type DictionaryProvider } from "./dictionary";
import { DEFAULT_TRANSLATION_PROVIDERS, type TranslationProvider } from "./translation";

export interface EnrichSummary {
  /** Filled from the network. */
  done: number;
  /** Filled from the local dictCache without a network request. */
  cached: number;
  notFound: number;
  failed: number;
  /** Skipped because offline, already filled, or marked done. */
  skipped: number;
}

/** Which incomplete entries a wordbook-wide enrichment run should target. */
export type EnrichMode = "pending" | "retry-not-found";

export interface EnrichOptions {
  providers?: readonly DictionaryProvider[];
  /**
   * Translation chain for Chinese definitions. Defaults to
   * DEFAULT_TRANSLATION_PROVIDERS; pass [] to skip translation entirely.
   */
  translationProviders?: readonly TranslationProvider[];
  /** Concurrent lookups (default 2, per roadmap guidance). */
  concurrency?: number;
  /** Delay between successive lookups per worker, ms (default 200). */
  delayMs?: number;
  /** Per-request timeout, ms (default 10000). */
  timeoutMs?: number;
  onProgress?: (processed: number, total: number) => void;
}

interface CachedPayload {
  provider: string;
  sourceUrl?: string;
  senses: Sense[];
}

function isOnline(): boolean {
  if (typeof navigator === "undefined") {
    return true;
  }
  // Browsers always provide a boolean; treat anything else as online.
  return typeof navigator.onLine !== "boolean" || navigator.onLine;
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/**
 * Apply an enrichment outcome to an entry and persist it. Only senses and
 * enrichment metadata change — headword/user data (mastery, favorite, note)
 * are always preserved.
 */
async function saveEnrichment(
  entry: WordEntry,
  senses: Sense[],
  enrichStatus: EnrichStatus,
  dictSource: DictSourceInfo | null,
): Promise<WordEntry> {
  const updated: WordEntry = {
    ...entry,
    senses,
    enrichStatus,
    dictSource,
    updatedAt: Date.now(),
  };
  await putRecord("entries", updated);
  return updated;
}

async function lookupWithTimeout(
  provider: DictionaryProvider,
  headword: string,
  timeoutMs: number,
): Promise<Awaited<ReturnType<DictionaryProvider["lookup"]>>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await provider.lookup(headword, controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

type EnrichOutcome = "done" | "cached" | "not-found" | "failed" | "skipped";

/** Enrich a single entry in place (persisted); no-op when not enrichable. */
export async function enrichEntry(
  entry: WordEntry,
  options: EnrichOptions = {},
): Promise<EnrichOutcome> {
  if (!isEnrichable(entry)) {
    return "skipped";
  }
  if (!isOnline()) {
    return "skipped";
  }
  const providers = options.providers ?? DEFAULT_PROVIDERS;
  const timeoutMs = options.timeoutMs ?? 10_000;

  // 1) Local cache first — offline replays never touch the network.
  const cache = await getRecord("dictCache", entry.normalizedHeadword);
  const cachedPayload = cache?.payload as CachedPayload | undefined;
  if (
    cache &&
    cachedPayload &&
    Array.isArray(cachedPayload.senses) &&
    cachedPayload.senses.length > 0
  ) {
    const filled = await fillChineseDefinitions(cachedPayload.senses, options);
    await saveEnrichment(entry, filled.senses, "done", {
      provider: cachedPayload.provider,
      url: cachedPayload.sourceUrl,
      fetchedAt: cache.fetchedAt,
    });
    if (filled.translated > 0) {
      await putRecord("dictCache", {
        ...cache,
        payload: { ...cachedPayload, senses: filled.senses },
      });
    }
    return "cached";
  }

  // 2) Providers in order until one finds the word.
  let sawNotFound = false;
  let lastProvider: DictionaryProvider | undefined;
  for (const provider of providers) {
    lastProvider = provider;
    let result: Awaited<ReturnType<DictionaryProvider["lookup"]>>;
    try {
      result = await lookupWithTimeout(provider, entry.headword, timeoutMs);
    } catch {
      // Abort (timeout) or a throwing provider counts as a failed attempt;
      // fall through to the next provider, then mark failed.
      continue;
    }
    if (result.status === "found" && result.senses.length > 0) {
      const filled = await fillChineseDefinitions(result.senses, options);
      result = { ...result, senses: filled.senses };
      const fetchedAt = Date.now();
      const cacheEntry: DictCacheEntry = {
        key: entry.normalizedHeadword,
        headword: entry.headword,
        payload: {
          provider: provider.id,
          sourceUrl: result.sourceUrl,
          senses: result.senses,
        } satisfies CachedPayload,
        fetchedAt,
      };
      await putRecord("dictCache", cacheEntry);
      await saveEnrichment(entry, result.senses, "done", {
        provider: provider.id,
        url: result.sourceUrl,
        fetchedAt,
      });
      return "done";
    }
    if (result.status === "not-found") {
      sawNotFound = true;
    }
    // "error" results fall through to the next provider.
  }

  if (sawNotFound) {
    await saveEnrichment(entry, entry.senses, "not-found", {
      provider: lastProvider?.id ?? "unknown",
      fetchedAt: Date.now(),
    });
    return "not-found";
  }
  await saveEnrichment(entry, entry.senses, "failed", entry.dictSource);
  return "failed";
}

/**
 * Enrich many entries with bounded concurrency. Offline runs resolve
 * immediately with everything skipped and no network activity.
 */
export async function enrichEntries(
  entries: readonly WordEntry[],
  options: EnrichOptions = {},
): Promise<EnrichSummary> {
  const summary: EnrichSummary = { done: 0, cached: 0, notFound: 0, failed: 0, skipped: 0 };
  if (entries.length === 0) {
    return summary;
  }
  if (!isOnline()) {
    summary.skipped = entries.length;
    return summary;
  }

  const concurrency = Math.max(1, options.concurrency ?? 2);
  const delayMs = options.delayMs ?? 200;
  let processed = 0;
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < entries.length) {
      const entry = entries[nextIndex] as WordEntry;
      nextIndex += 1;
      const outcome = await enrichEntry(entry, options);
      if (outcome === "done") summary.done += 1;
      else if (outcome === "cached") summary.cached += 1;
      else if (outcome === "not-found") summary.notFound += 1;
      else if (outcome === "failed") summary.failed += 1;
      else summary.skipped += 1;
      processed += 1;
      options.onProgress?.(processed, entries.length);
      await sleep(delayMs);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, () => worker()));
  return summary;
}

/** Which entries a wordbook-wide run targets for the given mode. */
export function selectEnrichTargets(entries: readonly WordEntry[], mode: EnrichMode): WordEntry[] {
  return entries.filter((entry) => {
    if (!isEnrichable(entry)) {
      return false;
    }
    return mode === "retry-not-found"
      ? entry.enrichStatus === "not-found"
      : entry.enrichStatus === "pending" || entry.enrichStatus === "failed";
  });
}

/** Enrich every pending/failed (or not-found) entry of one wordbook. */
export async function enrichWordbook(
  wordbookId: string,
  mode: EnrichMode = "pending",
  options: EnrichOptions = {},
): Promise<EnrichSummary> {
  const entries = await getAllByIndex("entries", "by-wordbookId", wordbookId);
  return enrichEntries(selectEnrichTargets(entries, mode), options);
}

/**
 * The merged "联网补全" run-frame: enrich pending/failed entries (which also
 * fills their Chinese definitions) and then translate the Chinese
 * definitions still missing on entries that already have English senses.
 */
export async function enrichAndTranslateWordbook(
  wordbookId: string,
  options: EnrichOptions = {},
): Promise<{ enrich: EnrichSummary; translate: TranslateSummary }> {
  const enrich = await enrichWordbook(wordbookId, "pending", options);
  const translate = await translateWordbook(wordbookId, options);
  return { enrich, translate };
}

/* --------------------- Chinese definition completion --------------------- */

export interface TranslateSummary {
  /** Entries that gained at least one Chinese definition. */
  translatedEntries: number;
  translatedLines: number;
  failedLines: number;
  skipped: number;
}

async function translateWithTimeout(
  provider: TranslationProvider,
  text: string,
  timeoutMs: number,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await provider.translate(text, controller.signal);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function copySenses(senses: readonly Sense[]): Sense[] {
  return senses.map((sense) => ({
    ...sense,
    definitions: [...sense.definitions],
    definitionsZh: [...senseDefinitionsZh(sense)],
    examples: [...sense.examples],
  }));
}

/**
 * Fill missing Chinese definitions on a copy of `senses` (already-translated
 * lines are kept as-is). Offline or disabled providers leave senses untouched.
 */
export async function fillChineseDefinitions(
  senses: readonly Sense[],
  options: EnrichOptions = {},
): Promise<{ senses: Sense[]; translated: number; failed: number }> {
  const copied = copySenses(senses);
  const providers = options.translationProviders ?? DEFAULT_TRANSLATION_PROVIDERS;
  let translated = 0;
  let failed = 0;
  if (providers.length === 0 || !isOnline()) {
    return { senses: copied, translated, failed };
  }
  const timeoutMs = options.timeoutMs ?? 10_000;
  const delayMs = options.delayMs ?? 200;

  for (const sense of copied) {
    const zh = [...senseDefinitionsZh(sense)];
    for (let index = 0; index < sense.definitions.length; index += 1) {
      if (zh[index]?.trim()) {
        continue;
      }
      const definition = sense.definitions[index] as string;
      let result: string | null = null;
      for (const provider of providers) {
        result = await translateWithTimeout(provider, definition, timeoutMs);
        if (result) {
          break;
        }
      }
      if (result) {
        while (zh.length <= index) {
          zh.push("");
        }
        zh[index] = result;
        translated += 1;
      } else {
        failed += 1;
      }
      await sleep(delayMs);
    }
    sense.definitionsZh = zh;
  }
  return { senses: copied, translated, failed };
}

/** Add missing Chinese definitions to one stored entry (and its cache copy). */
export async function translateEntry(
  entry: WordEntry,
  options: EnrichOptions = {},
): Promise<{ translated: number; failed: number }> {
  if (!needsTranslation(entry) || !isOnline()) {
    return { translated: 0, failed: 0 };
  }
  const filled = await fillChineseDefinitions(entry.senses, options);
  if (filled.translated > 0) {
    await putRecord("entries", {
      ...entry,
      senses: filled.senses,
      updatedAt: Date.now(),
    });
    const cache = await getRecord("dictCache", entry.normalizedHeadword);
    const cachedPayload = cache?.payload as CachedPayload | undefined;
    if (cache && cachedPayload) {
      await putRecord("dictCache", {
        ...cache,
        payload: { ...cachedPayload, senses: filled.senses },
      });
    }
  }
  return { translated: filled.translated, failed: filled.failed };
}

/** Entries carrying English definitions that still lack Chinese ones. */
export function selectTranslationTargets(entries: readonly WordEntry[]): WordEntry[] {
  return entries.filter((entry) => needsTranslation(entry));
}

/** Translate missing Chinese definitions for many entries (bounded concurrency). */
export async function translateEntries(
  entries: readonly WordEntry[],
  options: EnrichOptions = {},
): Promise<TranslateSummary> {
  const summary: TranslateSummary = {
    translatedEntries: 0,
    translatedLines: 0,
    failedLines: 0,
    skipped: 0,
  };
  if (entries.length === 0) {
    return summary;
  }
  if (!isOnline()) {
    summary.skipped = entries.length;
    return summary;
  }

  const concurrency = Math.max(1, options.concurrency ?? 2);
  let processed = 0;
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < entries.length) {
      const entry = entries[nextIndex] as WordEntry;
      nextIndex += 1;
      const { translated, failed } = await translateEntry(entry, options);
      if (translated > 0) {
        summary.translatedEntries += 1;
      }
      summary.translatedLines += translated;
      summary.failedLines += failed;
      processed += 1;
      options.onProgress?.(processed, entries.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, () => worker()));
  return summary;
}

/** Add missing Chinese definitions to every entry of one wordbook. */
export async function translateWordbook(
  wordbookId: string,
  options: EnrichOptions = {},
): Promise<TranslateSummary> {
  const entries = await getAllByIndex("entries", "by-wordbookId", wordbookId);
  return translateEntries(selectTranslationTargets(entries), options);
}
