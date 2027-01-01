/**
 * IndexedDB schema for 轻松学习系列之单词.
 *
 * The database is named `easy-vocab` and versioned; future schema changes
 * must bump {@link DB_VERSION} and add an upgrade step in `database.ts`
 * instead of wiping existing stores, so user data survives upgrades.
 */
export const DB_NAME = "easy-vocab";
export const DB_VERSION = 1;

export const STORE_NAMES = ["wordbooks", "entries", "importJobs", "dictCache"] as const;

export type StoreName = (typeof STORE_NAMES)[number];

/** 熟记程度：new = 尚未标记，mastered = 已熟记，unknown = 陌生（待加强）。 */
export type Mastery = "new" | "mastered" | "unknown";

export interface Wordbook {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
}

export interface WordEntry {
  id: string;
  wordbookId: string;
  /** 展示用单词/短语，如 "Hello World"。 */
  headword: string;
  /** 归一化后的词头（小写、空白折叠），用于匹配与去重。 */
  normalizedHeadword: string;
  phonetic: string;
  partOfSpeech: string;
  definitions: string[];
  examples: string[];
  /** 用户自定义笔记。 */
  note: string;
  mastery: Mastery;
  favorite: boolean;
  source: "manual" | "import";
  createdAt: number;
  updatedAt: number;
}

export interface ImportJob {
  id: string;
  wordbookId: string;
  /** 来源文件名；来自剪贴板的导入为空字符串。 */
  fileName: string;
  total: number;
  imported: number;
  skipped: number;
  status: "pending" | "running" | "done" | "failed";
  errorMessage: string;
  createdAt: number;
  updatedAt: number;
}

/** 词典查询缓存，key 为 `normalizedHeadword`（后续接入词典来源时可扩展）。 */
export interface DictCacheEntry {
  key: string;
  headword: string;
  /** 原始词典响应（结构随词典来源而定），离线时直接回放。 */
  payload: unknown;
  fetchedAt: number;
}

/** Store name → stored value type, used by the generic helpers in `database.ts`. */
export interface VocabDBSchema {
  wordbooks: Wordbook;
  entries: WordEntry;
  importJobs: ImportJob;
  dictCache: DictCacheEntry;
}
