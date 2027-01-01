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

/** Maximum allowed length of one imported word/phrase (characters). */
export const MAX_HEADWORD_LENGTH = 120;

/** Control characters other than tab/newline — treated as invalid input. */
// eslint-disable-next-line no-control-regex -- intentionally detecting control characters in imported text
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export interface InvalidLine {
  /** 1-based line number in the source text. */
  lineNumber: number;
  /** Offending line content (trimmed). */
  raw: string;
  reason: string;
}

export interface ParsedImportText {
  /** Unique candidate words/phrases in source order (first spelling kept). */
  candidates: string[];
  /** Lines rejected with an explicit reason (never dropped silently). */
  invalidLines: InvalidLine[];
  /** Lines dropped as duplicates of an earlier line in the same text. */
  duplicateWithinText: number;
  /** Blank lines and `#` comment lines that were ignored. */
  ignoredLines: number;
}

/**
 * Parse a one-word-per-line import text (file, paste or drag-and-drop).
 *
 * - A leading UTF-8 BOM is stripped; `\r\n`, `\r` and `\n` all work.
 * - Blank lines and lines starting with `#` are ignored (counted).
 * - Internal whitespace collapses to one space so phrases stay intact.
 * - Lines longer than {@link MAX_HEADWORD_LENGTH} or containing control
 *   characters are reported as invalid with their line number and reason.
 * - Duplicates within the text are removed case-insensitively (counted),
 *   keeping the first spelling.
 */
export function parseImportText(text: string): ParsedImportText {
  const seen = new Set<string>();
  const candidates: string[] = [];
  const invalidLines: InvalidLine[] = [];
  let duplicateWithinText = 0;
  let ignoredLines = 0;

  const withoutBom = text.replace(/^\uFEFF/, "");
  const rawLines = withoutBom.split(/\r\n|\r|\n/);
  rawLines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    if (CONTROL_CHARS.test(rawLine)) {
      invalidLines.push({
        lineNumber,
        raw: rawLine.trim(),
        reason: "包含异常字符",
      });
      return;
    }
    const line = collapseWhitespace(rawLine);
    if (!line || line.startsWith("#")) {
      ignoredLines += 1;
      return;
    }
    if (line.length > MAX_HEADWORD_LENGTH) {
      invalidLines.push({
        lineNumber,
        raw: line,
        reason: `超过最大长度（${MAX_HEADWORD_LENGTH} 字符）`,
      });
      return;
    }
    const key = normalizeHeadword(line);
    if (seen.has(key)) {
      duplicateWithinText += 1;
      return;
    }
    seen.add(key);
    candidates.push(line);
  });

  return { candidates, invalidLines, duplicateWithinText, ignoredLines };
}

/**
 * Parse a one-word-per-line text (file or clipboard) into a clean word list.
 * Convenience wrapper over {@link parseImportText} for callers that do not
 * need invalid-line reporting.
 */
export function parseWordList(text: string): string[] {
  return parseImportText(text).candidates;
}
