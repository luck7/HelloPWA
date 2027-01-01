import { getAllByIndex, putEntriesBatch, putRecord } from "../db/database";
import { buildEntry, getWordbook } from "../db/repositories";
import type { ImportJob, ImportSourceType, WordEntry } from "../db/schema";
import { createId } from "../domain/id";
import { buildImportPlan } from "../domain/import";
import { normalizeHeadword } from "../domain/text";

/** Entries written per transaction batch (keeps the UI responsive). */
export const IMPORT_BATCH_SIZE = 100;

export interface ExecuteImportInput {
  wordbookId: string;
  sourceType: ImportSourceType;
  /** File name for file/drag imports; "" for paste imports. */
  fileName: string;
  /** Parsed candidate words (already de-duplicated within the source text). */
  candidates: readonly string[];
  /** Number of invalid lines found while parsing (for the job record). */
  invalidCount: number;
  /** When true, existing words are overwritten (spelling updated); else skipped. */
  overwrite: boolean;
  /** Progress callback: (processed, total) after each written batch. */
  onProgress?: (processed: number, total: number) => void;
}

export interface ImportResult {
  job: ImportJob;
  imported: number;
  overwritten: number;
  skippedDuplicates: number;
}

function nextTick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function writeInBatches(
  entries: readonly WordEntry[],
  initialProcessed: number,
  total: number,
  onProgress?: (processed: number, total: number) => void,
): Promise<number> {
  let processed = initialProcessed;
  for (let offset = 0; offset < entries.length; offset += IMPORT_BATCH_SIZE) {
    await putEntriesBatch(entries.slice(offset, offset + IMPORT_BATCH_SIZE));
    processed += Math.min(IMPORT_BATCH_SIZE, entries.length - offset);
    onProgress?.(processed, total);
    // Yield to the event loop so progress rendering can paint.
    await nextTick();
  }
  return processed;
}

/**
 * Execute a confirmed import: write new entries (and overwrites) in batches
 * and record an `ImportJob` for traceability. Overwriting only refreshes the
 * existing entry's headword spelling — its phonetic/definitions/mastery and
 * other user data are preserved.
 */
export async function executeImport(input: ExecuteImportInput): Promise<ImportResult> {
  const wordbook = await getWordbook(input.wordbookId);
  if (!wordbook) {
    throw new Error("导入目标单词本不存在");
  }

  const now = Date.now();
  const job: ImportJob = {
    id: createId(),
    wordbookId: input.wordbookId,
    sourceType: input.sourceType,
    fileName: input.fileName,
    total: input.candidates.length,
    imported: 0,
    overwritten: 0,
    skipped: 0,
    invalidCount: input.invalidCount,
    status: "running",
    errorMessage: "",
    createdAt: now,
    updatedAt: now,
  };
  await putRecord("importJobs", job);

  try {
    const existing = await getAllByIndex("entries", "by-wordbookId", input.wordbookId);
    const existingByNormalized = new Map(
      existing.map((entry) => [entry.normalizedHeadword, entry]),
    );
    const existingNormalized = new Set(existingByNormalized.keys());
    const plan = buildImportPlan(input.candidates, existingNormalized, input.overwrite);
    const totalToWrite = plan.newWords.length + plan.overwriteWords.length;

    const newEntries = plan.newWords.map((word) => buildEntry(input.wordbookId, word, "import"));
    let processed = await writeInBatches(newEntries, 0, totalToWrite, input.onProgress);

    const overwriteTime = Date.now();
    const overwrittenEntries: WordEntry[] = plan.overwriteWords.map((word) => {
      const existingEntry = existingByNormalized.get(normalizeHeadword(word)) as WordEntry;
      return {
        ...existingEntry,
        headword: word,
        updatedAt: overwriteTime,
      };
    });
    processed = await writeInBatches(overwrittenEntries, processed, totalToWrite, input.onProgress);
    void processed;

    job.imported = plan.newWords.length;
    job.overwritten = plan.overwriteWords.length;
    job.skipped = plan.duplicateWords.length;
    job.status = "done";
    job.updatedAt = Date.now();
    await putRecord("importJobs", job);

    return {
      job,
      imported: job.imported,
      overwritten: job.overwritten,
      skippedDuplicates: job.skipped,
    };
  } catch (error) {
    job.status = "failed";
    job.errorMessage = error instanceof Error ? error.message : "导入失败";
    job.updatedAt = Date.now();
    await putRecord("importJobs", job).catch(() => undefined);
    throw error;
  }
}
