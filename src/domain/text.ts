/**
 * Pure text helpers for words/phrases. Kept DOM- and storage-free so they can
 * be unit-tested in Node and reused by import (M2) and dictionary code (M3).
 */

/** Collapse all runs of whitespace to single spaces and trim the ends. */
export function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Canonical form used for matching, de-duplication and cache keys:
 * trimmed, whitespace-collapsed and lower-cased ("  Hello   World " →
 * "hello world").
 */
export function normalizeHeadword(value: string): string {
  return collapseWhitespace(value).toLowerCase();
}

/**
 * Parse a one-word-per-line text (file or clipboard) into a clean word list.
 *
 * - Blank lines and lines starting with `#` (comments) are dropped.
 * - Each remaining line is trimmed; internal whitespace collapses to one
 *   space so multi-word phrases stay intact.
 * - Duplicates are removed case-insensitively, keeping the first spelling.
 */
export function parseWordList(text: string): string[] {
  const seen = new Set<string>();
  const words: string[] = [];

  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = collapseWhitespace(rawLine);
    if (!line || line.startsWith("#")) {
      continue;
    }
    const key = normalizeHeadword(line);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    words.push(line);
  }

  return words;
}
