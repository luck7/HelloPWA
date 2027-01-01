/**
 * English → Chinese translation providers (M3 补充）.
 *
 * Pluggable like the dictionary providers: the enrichment service tries
 * providers in order and keeps the first non-empty result. Both bundled
 * providers are free, keyless and CORS-enabled. If every provider fails the
 * definition simply stays untranslated (never fabricated) and can be retried.
 */
export interface TranslationProvider {
  readonly id: string;
  readonly label: string;
  /** Translate one English definition to Chinese; null when unavailable. */
  translate(text: string, signal?: AbortSignal): Promise<string | null>;
}

interface MyMemoryResponse {
  responseStatus?: number | string;
  responseData?: { translatedText?: string };
}

/** Parse a MyMemory response; exported pure for testing. */
export function parseMyMemoryResponse(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }
  const data = payload as MyMemoryResponse;
  const status = Number(data.responseStatus);
  if (status !== 200) {
    return null;
  }
  const translated = data.responseData?.translatedText?.trim();
  if (!translated) {
    return null;
  }
  // MyMemory reports quota/auth problems as warning text with status 200.
  if (/myMemory|invalid|quota/i.test(translated)) {
    return null;
  }
  return translated;
}

/** Parse a Google Translate (gtx) response; exported pure for testing. */
export function parseGoogleTranslateResponse(payload: unknown): string | null {
  if (!Array.isArray(payload) || !Array.isArray(payload[0])) {
    return null;
  }
  const segments = payload[0] as Array<unknown>;
  const parts: string[] = [];
  for (const segment of segments) {
    if (Array.isArray(segment) && typeof segment[0] === "string") {
      parts.push(segment[0]);
    }
  }
  const translated = parts.join("").trim();
  return translated || null;
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    return null;
  }
  return response.json();
}

/**
 * MyMemory (https://mymemory.translated.net/) — free anonymous tier, no key,
 * supports en|zh-CN pairs. The q parameter is capped around 500 characters,
 * which fits single definitions.
 */
export const myMemoryTranslationProvider: TranslationProvider = {
  id: "mymemory",
  label: "MyMemory 翻译",
  async translate(text, signal) {
    const trimmed = text.trim();
    if (!trimmed) {
      return null;
    }
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
        trimmed.slice(0, 450),
      )}&langpair=en|zh-CN`;
      return parseMyMemoryResponse(await fetchJson(url, signal));
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw error;
      }
      return null;
    }
  },
};

/**
 * Google Translate unofficial endpoint (client=gtx) as a fallback when
 * MyMemory is unavailable or rate-limited.
 */
export const googleTranslationProvider: TranslationProvider = {
  id: "google-translate",
  label: "Google 翻译",
  async translate(text, signal) {
    const trimmed = text.trim();
    if (!trimmed) {
      return null;
    }
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(
        trimmed,
      )}`;
      return parseGoogleTranslateResponse(await fetchJson(url, signal));
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw error;
      }
      return null;
    }
  },
};

/** Provider chain tried by the enrichment service, best first. */
export const DEFAULT_TRANSLATION_PROVIDERS: readonly TranslationProvider[] = [
  myMemoryTranslationProvider,
  googleTranslationProvider,
];
