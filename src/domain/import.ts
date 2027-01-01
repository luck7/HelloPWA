import { normalizeHeadword } from "./text";

/**
 * How parsed candidates split against the words already in the target
 * wordbook. Pure planning step shared by the preview UI and the importer.
 */
export interface ImportPlan {
  /** Candidates not present in the wordbook — will be added. */
  newWords: string[];
  /** Candidates already present — skipped (default strategy). */
  duplicateWords: string[];
  /** Candidates already present — will overwrite when `overwrite` is on. */
  overwriteWords: string[];
}

/**
 * Classify candidates against the target wordbook's normalized headwords.
 * With `overwrite = false` existing words land in `duplicateWords`; with
 * `overwrite = true` they land in `overwriteWords` instead.
 */
export function buildImportPlan(
  candidates: readonly string[],
  existingNormalizedHeadwords: ReadonlySet<string>,
  overwrite: boolean,
): ImportPlan {
  const newWords: string[] = [];
  const duplicateWords: string[] = [];
  const overwriteWords: string[] = [];

  for (const word of candidates) {
    if (!existingNormalizedHeadwords.has(normalizeHeadword(word))) {
      newWords.push(word);
    } else if (overwrite) {
      overwriteWords.push(word);
    } else {
      duplicateWords.push(word);
    }
  }

  return { newWords, duplicateWords, overwriteWords };
}
