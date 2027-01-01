/**
 * IndexedDB schema for 轻松学习系列之单词.
 *
 * The database is named `easy-vocab` and versioned; future schema changes
 * must bump {@link DB_VERSION} and add an upgrade step in `database.ts`
 * instead of wiping existing stores, so user data survives upgrades.
 */
export const DB_NAME = "easy-vocab";
export const DB_VERSION = 6;

export const STORE_NAMES = ["wordbooks", "entries", "importJobs", "dictCache"] as const;

export type StoreName = (typeof STORE_NAMES)[number];

/** 熟记程度：new = 尚未标记，mastered = 熟记，unknown = 陌生（待加强）。 */
export type Mastery = "new" | "mastered" | "unknown";

/**
 *Built-in collection books auto-created on first launch. Their contents
 * are computed from entry flags across all ordinary books (favorite →
 * "favorite", mastery mastered/unknown → the matching book), they cannot
 * be deleted, and entries cannot be added to them directly.
 */
export type SystemBookKind = "favorite" | "mastered" | "unknown";

export interface Wordbook {
  id: string;
  name: string;
  description: string;
  /** 系统单词本类型；普通单词本无此字段（旧数据同样视为普通本）。 */
  systemKind?: SystemBookKind;
  createdAt: number;
  updatedAt: number;
}

/** One part-of-speech group of a word's senses （音标通常只挂在首组）。 */
export interface Sense {
  partOfSpeech: string;
  phonetic: string;
  definitions: string[];
  /** 中文释义，与 definitions 按下标对应；缺省（undefined）视为尚未补全。 */
  definitionsZh?: string[];
  examples: string[];
}

/** Where dictionary enrichment data came from (溯源）. */
export interface DictSourceInfo {
  provider: string;
  url?: string;
  fetchedAt: number;
}

/**
 * Dictionary enrichment state:
 * pending = 待补全， done = 已补全（含手工填写的词条信息）,
 * not-found = 词典未找到， failed = 请求失败可重试。
 */
export type EnrichStatus = "pending" | "done" | "not-found" | "failed";

export interface WordEntry {
  id: string;
  wordbookId: string;
  /** 展示用单词/短语，如 "Hello World"。 */
  headword: string;
  /** 归一化后的词头（小写、空白折叠），用于匹配与去重。 */
  normalizedHeadword: string;
  /** 结构化释义（按词性分组；手工编辑与网络补全共用）。 */
  senses: Sense[];
  enrichStatus: EnrichStatus;
  /** 词典补全来源；手工填写的词条为 null。 */
  dictSource: DictSourceInfo | null;
  /** 用户自定义笔记。 */
  note: string;
  mastery: Mastery;
  favorite: boolean;
  /** 累计被标记/复习次数（背单词轻量复习策略用）。 */
  reviewCount: number;
  /** 上次标记时间；从未标记时为 null。 */
  lastReviewedAt: number | null;
  source: "manual" | "import";
  createdAt: number;
  updatedAt: number;
}

export type ImportSourceType = "file" | "paste" | "drag";

export interface ImportJob {
  id: string;
  wordbookId: string;
  sourceType: ImportSourceType;
  /** 来源文件名；来自剪贴板粘贴的导入为空字符串。 */
  fileName: string;
  /** 候选单词总数（解析后、去掉文本内重复后的词条数）。 */
  total: number;
  /** 实际新增的词条数。 */
  imported: number;
  /** 覆盖已有词条的数量（未启用覆盖策略时为 0）。 */
  overwritten: number;
  /** 因与已有词条重复而跳过的数量。 */
  skipped: number;
  /** 无效行数量（超长或含异常字符）。 */
  invalidCount: number;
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
