import type { Sense } from "../db/schema";

/**
 * Pluggable dictionary providers (M3). The enrichment service tries providers
 * in order; adding a new trustworthy source means implementing this interface
 * and inserting it into {@link DEFAULT_PROVIDERS} — no fabricated content is
 * ever generated locally, every sense comes from a provider response.
 */
export type LookupResult =
  | { status: "found"; senses: Sense[]; sourceUrl?: string }
  | { status: "not-found" }
  | { status: "error"; message: string };

export interface DictionaryProvider {
  readonly id: string;
  readonly label: string;
  lookup(headword: string, signal?: AbortSignal): Promise<LookupResult>;
}

const MAX_DEFINITIONS_PER_SENSE = 5;
const MAX_EXAMPLES_PER_SENSE = 3;

interface FreeDictionaryResponseEntry {
  word?: string;
  phonetic?: string;
  phonetics?: Array<{ text?: string }>;
  meanings?: Array<{
    partOfSpeech?: string;
    definitions?: Array<{ definition?: string; example?: string }>;
  }>;
  sourceUrls?: string[];
}

/**
 * Parse a Free Dictionary API payload into structured senses.
 * The word-level phonetic is attached to the first sense only.
 * Exported pure for testing; returns [] when nothing usable is present.
 */
export function parseFreeDictionaryResponse(payload: unknown): {
  senses: Sense[];
  sourceUrl?: string;
} {
  if (!Array.isArray(payload) || payload.length === 0) {
    return { senses: [] };
  }
  const entry = payload[0] as FreeDictionaryResponseEntry;
  const wordPhonetic =
    entry.phonetic?.trim() ||
    entry.phonetics?.find((item) => item.text?.trim())?.text?.trim() ||
    "";

  const senses: Sense[] = [];
  for (const meaning of entry.meanings ?? []) {
    const definitions: string[] = [];
    const examples: string[] = [];
    for (const def of meaning.definitions ?? []) {
      const definition = def.definition?.trim();
      if (definition && definitions.length < MAX_DEFINITIONS_PER_SENSE) {
        definitions.push(definition);
      }
      const example = def.example?.trim();
      if (example && examples.length < MAX_EXAMPLES_PER_SENSE && !examples.includes(example)) {
        examples.push(example);
      }
    }
    if (definitions.length === 0) {
      continue;
    }
    senses.push({
      partOfSpeech: meaning.partOfSpeech?.trim() ?? "",
      phonetic: senses.length === 0 ? wordPhonetic : "",
      definitions,
      definitionsZh: [],
      examples,
    });
  }

  return { senses, sourceUrl: entry.sourceUrls?.[0] };
}

/**
 * Free Dictionary API (https://dictionaryapi.dev/) — a free, no-key service
 * backed by Wiktionary data covering word definitions, phonetics and
 * examples. Phrases that it does not know simply return not-found.
 */
export const freeDictionaryProvider: DictionaryProvider = {
  id: "free-dictionary",
  label: "Free Dictionary API",
  async lookup(headword, signal) {
    const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(headword)}`;
    let response: Response;
    try {
      response = await fetch(url, { signal });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw error;
      }
      return { status: "error", message: error instanceof Error ? error.message : "网络请求失败" };
    }

    if (response.status === 404) {
      return { status: "not-found" };
    }
    if (!response.ok) {
      return { status: "error", message: `HTTP ${response.status}` };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { status: "error", message: "词典响应解析失败" };
    }
    const { senses, sourceUrl } = parseFreeDictionaryResponse(payload);
    if (senses.length === 0) {
      return { status: "not-found" };
    }
    return { status: "found", senses, sourceUrl };
  },
};

/** Provider chain tried by the enrichment service, best first. */
export const DEFAULT_PROVIDERS: readonly DictionaryProvider[] = [freeDictionaryProvider];
