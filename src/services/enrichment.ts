import { getAllByIndex, getRecord, putRecord } from "../db/database";
import type { DictCacheEntry, DictSourceInfo, EnrichStatus, Sense, WordEntry } from "../db/schema";
import { isEnrichable } from "../domain/entries";
import { DEFAULT_PROVIDERS, type DictionaryProvider } from "./dictionary";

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
    await saveEnrichment(entry, cachedPayload.senses, "done", {
      provider: cachedPayload.provider,
      url: cachedPayload.sourceUrl,
      fetchedAt: cache.fetchedAt,
    });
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
