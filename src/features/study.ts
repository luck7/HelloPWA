import {
  listEntriesForBook,
  listWordbooksWithStats,
  setEntryFavorite,
  setEntryMastery,
} from "../db/repositories";
import type { Mastery, WordEntry } from "../db/schema";
import { primaryPhonetic } from "../domain/entries";
import {
  buildStudyQueue,
  filterEntriesForStudy,
  STUDY_FILTER_LABEL,
  STUDY_FILTERS,
  type StudyFilter,
} from "../domain/study";
import { showToast } from "../ui/toast";
import { getStoredCurrentWordbookId } from "./wordbooks";

/** localStorage key for the in-progress study session (resume after exiting). */
const SESSION_KEY = "easy-vocab:studySession";

interface SavedStudySession {
  bookId: string;
  filter: StudyFilter;
  queueIds: string[];
  index: number;
  marks: Partial<Record<string, Mastery>>;
}

function getElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return element;
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function isStudyFilter(value: string): value is StudyFilter {
  return (STUDY_FILTERS as readonly string[]).includes(value);
}

function loadSavedSession(): SavedStudySession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<SavedStudySession>;
    if (
      typeof parsed.bookId !== "string" ||
      typeof parsed.filter !== "string" ||
      !isStudyFilter(parsed.filter) ||
      !Array.isArray(parsed.queueIds) ||
      typeof parsed.index !== "number" ||
      !parsed.marks ||
      typeof parsed.marks !== "object"
    ) {
      return null;
    }
    return {
      bookId: parsed.bookId,
      filter: parsed.filter,
      queueIds: parsed.queueIds.filter((id): id is string => typeof id === "string"),
      index: parsed.index,
      marks: parsed.marks,
    };
  } catch {
    return null;
  }
}

/**
 * Wire up the 背单词 panel (M4): pick a wordbook + filter, flip cards,
 * mark 熟记/陌生， toggle 收藏， navigate with progress and a session
 * summary. Marks and favorites persist immediately; the in-progress session
 * (queue order, position, marks) is saved to localStorage so quitting and
 * returning resumes where you left off. Works fully offline.
 */
export function initStudyPanel(): void {
  const setupView = getElement<HTMLElement>("#study-setup");
  const sessionView = getElement<HTMLElement>("#study-session");
  const summaryView = getElement<HTMLElement>("#study-summary");
  const bookSelect = getElement<HTMLSelectElement>("#study-book-select");
  const filterSelect = getElement<HTMLSelectElement>("#study-filter");
  const startBtn = getElement<HTMLButtonElement>("#study-start-btn");
  const resumeBtn = getElement<HTMLButtonElement>("#study-resume-btn");
  const setupHint = getElement<HTMLElement>("#study-setup-hint");
  const emptyBooks = getElement<HTMLElement>("#study-empty-books");

  const sessionTitle = getElement<HTMLElement>("#study-session-title");
  const sessionMeta = getElement<HTMLElement>("#study-session-meta");
  const progressBar = getElement<HTMLElement>("#study-progress-bar");
  const progressText = getElement<HTMLElement>("#study-progress-text");
  const sessionStats = getElement<HTMLElement>("#study-session-stats");
  const card = getElement<HTMLElement>("#study-card");
  const cardFront = getElement<HTMLElement>("#study-card-front");
  const cardBack = getElement<HTMLElement>("#study-card-back");
  const actionsRow = getElement<HTMLElement>("#study-actions");
  const markUnknownBtn = getElement<HTMLButtonElement>("#study-mark-unknown");
  const markMasteredBtn = getElement<HTMLButtonElement>("#study-mark-mastered");
  const favoriteBtn = getElement<HTMLButtonElement>("#study-toggle-favorite");
  const prevBtn = getElement<HTMLButtonElement>("#study-prev-btn");
  const nextBtn = getElement<HTMLButtonElement>("#study-next-btn");

  const summaryTotal = getElement<HTMLElement>("#summary-total");
  const summaryMarked = getElement<HTMLElement>("#summary-marked");
  const summaryMastered = getElement<HTMLElement>("#summary-mastered");
  const summaryUnknown = getElement<HTMLElement>("#summary-unknown");
  const summaryFavorite = getElement<HTMLElement>("#summary-favorite");

  /* ------------------------------ State ------------------------------ */

  let books: Array<{ id: string; name: string }> = [];
  let sessionBookId: string | null = null;
  let sessionBookName = "";
  let sessionFilter: StudyFilter = "all";
  let queue: WordEntry[] = [];
  const entryCache = new Map<string, WordEntry>();
  let index = 0;
  let flipped = false;
  let marks: Partial<Record<string, Mastery>> = {};

  function persistSession(): void {
    if (!sessionBookId || queue.length === 0) {
      return;
    }
    const saved: SavedStudySession = {
      bookId: sessionBookId,
      filter: sessionFilter,
      queueIds: queue.map((entry) => entry.id),
      index,
      marks,
    };
    try {
      window.localStorage.setItem(SESSION_KEY, JSON.stringify(saved));
    } catch {
      // Best effort: marks themselves are already persisted in IndexedDB.
    }
  }

  function clearSavedSession(): void {
    try {
      window.localStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage failures.
    }
  }

  function currentEntry(): WordEntry | undefined {
    return queue[index];
  }

  function markedCounts(): { marked: number; mastered: number; unknown: number } {
    let mastered = 0;
    let unknown = 0;
    for (const value of Object.values(marks)) {
      if (value === "mastered") mastered += 1;
      else if (value === "unknown") unknown += 1;
    }
    const marked = Object.keys(marks).length;
    return { marked, mastered, unknown };
  }

  /* --------------------------- Setup rendering --------------------------- */

  async function refreshSetup(): Promise<void> {
    let stats;
    try {
      stats = await listWordbooksWithStats();
    } catch (error) {
      console.error("Failed to load wordbooks for study", error);
      setupHint.textContent = "本地数据库加载失败。";
      return;
    }
    books = stats.map((item) => ({
      id: item.wordbook.id,
      name: item.wordbook.name,
      systemKind: item.wordbook.systemKind,
    }));

    const saved = loadSavedSession();
    const preferredId = saved?.bookId ?? getStoredCurrentWordbookId();
    bookSelect.replaceChildren();
    for (const book of books) {
      const option = createElement("option", undefined, book.name);
      option.value = book.id;
      bookSelect.append(option);
    }
    if (preferredId && books.some((book) => book.id === preferredId)) {
      bookSelect.value = preferredId;
    }
    if (saved && books.some((book) => book.id === saved.bookId)) {
      filterSelect.value = saved.filter;
    }

    emptyBooks.hidden = books.length > 0;
    startBtn.disabled = books.length === 0;
    await refreshFilterCounts();
    refreshResumeButton();
  }

  async function refreshFilterCounts(): Promise<void> {
    const bookId = bookSelect.value;
    let entries: WordEntry[] = [];
    if (bookId) {
      try {
        entries = await listEntriesForBook(
          books.find((book) => book.id === bookId) ?? {
            id: bookId,
          },
        );
      } catch (error) {
        console.error("Failed to load entries for study filters", error);
      }
    }
    for (const option of Array.from(filterSelect.options)) {
      const filter = option.value as StudyFilter;
      option.textContent = `${STUDY_FILTER_LABEL[filter]}（${filterEntriesForStudy(entries, filter).length}）`;
    }
    const selected = filterSelect.value as StudyFilter;
    const count = filterEntriesForStudy(entries, selected).length;
    setupHint.textContent =
      books.length === 0
        ? ""
        : entries.length === 0
          ? "这个单词本还没有词条，先去添加或导入一些单词。"
          : count === 0
            ? `该范围下没有单词，换个筛选范围试试。`
            : `该范围共 ${count} 个单词，全部保存在本地，可离线背诵。`;
  }

  function refreshResumeButton(): void {
    const saved = loadSavedSession();
    const usable =
      saved !== null && saved.queueIds.length > 0 && books.some((book) => book.id === saved.bookId);
    resumeBtn.hidden = !usable;
    if (usable && saved) {
      const done = Object.keys(saved.marks).length;
      resumeBtn.textContent = `继续上次背诵（已标记 ${done}/${saved.queueIds.length}）`;
    }
  }

  /* --------------------------- Session rendering --------------------------- */

  function showView(view: "setup" | "session" | "summary"): void {
    setupView.hidden = view !== "setup";
    sessionView.hidden = view !== "session";
    summaryView.hidden = view !== "summary";
  }

  function renderCardFront(entry: WordEntry): void {
    cardFront.replaceChildren();
    const word = createElement("div", "study-word");
    word.append(createElement("span", undefined, entry.headword));
    if (entry.favorite) {
      const star = createElement("span", "fav-star", "★");
      star.title = "已收藏";
      word.append(star);
    }
    cardFront.append(word);
    const phonetic = primaryPhonetic(entry);
    if (phonetic) {
      cardFront.append(createElement("p", "study-phonetic", phonetic));
    }
    cardFront.append(createElement("p", "study-card-hint", "点击卡片或按空格翻面查看释义"));
  }

  function renderSenseBack(entry: WordEntry): void {
    cardBack.replaceChildren();
    if (entry.senses.length === 0) {
      cardBack.append(
        createElement(
          "p",
          "study-no-info",
          "暂无释义信息。联网后可在单词本中补全，或点「编辑」手工填写。",
        ),
      );
      return;
    }

    for (const sense of entry.senses) {
      const block = createElement("div", "study-sense");
      const head = createElement("div", "study-sense-head");
      if (sense.partOfSpeech) {
        head.append(createElement("span", "entry-pos", sense.partOfSpeech));
      }
      if (sense.phonetic) {
        head.append(createElement("span", "entry-phonetic", sense.phonetic));
      }
      if (head.childNodes.length > 0) {
        block.append(head);
      }

      const zhList = (sense.definitionsZh ?? []).filter(Boolean);
      const enList = sense.definitions;
      const addList = (items: string[], className: string) => {
        if (items.length === 0) return;
        const list = createElement("ul", className);
        for (const item of items) {
          list.append(createElement("li", undefined, item));
        }
        block.append(list);
      };
      if (zhList.length > 0) {
        addList(zhList, "study-defs");
        addList(enList, "study-defs study-defs-en");
      } else {
        addList(enList, "study-defs");
      }
      addList(sense.examples, "study-examples");
      cardBack.append(block);
    }

    if (entry.note) {
      cardBack.append(createElement("p", "entry-note", `笔记：${entry.note}`));
    }
  }

  function renderActions(entry: WordEntry): void {
    markMasteredBtn.classList.toggle("is-marked", entry.mastery === "mastered");
    markUnknownBtn.classList.toggle("is-marked", entry.mastery === "unknown");
    favoriteBtn.textContent = entry.favorite ? "★ 已收藏" : "☆ 收藏";
    favoriteBtn.setAttribute("aria-pressed", String(entry.favorite));
  }

  function renderSessionChrome(): void {
    const total = queue.length;
    progressBar.style.width = total > 0 ? `${((index + 1) / total) * 100}%` : "0%";
    progressText.textContent =
      total > 0 ? `第 ${index + 1} / ${total} 个 · 筛选：${STUDY_FILTER_LABEL[sessionFilter]}` : "";
    const { marked, mastered, unknown } = markedCounts();
    sessionStats.textContent = `已标记 ${marked} · 熟记 ${mastered} · 陌生 ${unknown}`;
    prevBtn.disabled = index <= 0;
    nextBtn.textContent = index >= total - 1 ? "查看小结" : "下一词";
  }

  function renderCard(): void {
    const entry = currentEntry();
    if (!entry) {
      return;
    }
    flipped = false;
    cardFront.hidden = false;
    cardBack.hidden = true;
    actionsRow.hidden = true;
    card.setAttribute("aria-label", `单词 ${entry.headword}，点击翻面`);
    renderCardFront(entry);
    renderSenseBack(entry);
    renderActions(entry);
    renderSessionChrome();
  }

  function flipCard(): void {
    const entry = currentEntry();
    if (!entry || flipped) {
      return;
    }
    flipped = true;
    cardFront.hidden = true;
    cardBack.hidden = false;
    actionsRow.hidden = false;
    card.setAttribute("aria-label", `单词 ${entry.headword} 的释义，标记熟记或陌生`);
    renderActions(entry);
  }

  /* --------------------------- Session actions --------------------------- */

  function updateCached(entry: WordEntry): void {
    entryCache.set(entry.id, entry);
    const position = queue.findIndex((item) => item.id === entry.id);
    if (position >= 0) {
      queue[position] = entry;
    }
  }

  async function advance(): Promise<void> {
    index += 1;
    persistSession();
    if (index >= queue.length) {
      finishSession();
      return;
    }
    renderCard();
  }

  async function markCurrent(mastery: Mastery): Promise<void> {
    const entry = currentEntry();
    if (!entry) {
      return;
    }
    let updated: WordEntry;
    try {
      updated = await setEntryMastery(entry.id, mastery);
    } catch (error) {
      console.error("Failed to mark entry", error);
      showToast("标记保存失败，请稍后重试");
      return;
    }
    updateCached(updated);
    marks[updated.id] = mastery;
    persistSession();
    await advance();
  }

  async function toggleCurrentFavorite(): Promise<void> {
    const entry = currentEntry();
    if (!entry) {
      return;
    }
    try {
      const updated = await setEntryFavorite(entry.id, !entry.favorite);
      updateCached(updated);
      renderCardFront(updated);
      renderActions(updated);
      persistSession();
      showToast(
        updated.favorite ? `已收藏「${updated.headword}」` : `已取消收藏「${updated.headword}」`,
      );
    } catch (error) {
      console.error("Failed to toggle favorite", error);
      showToast("收藏保存失败，请稍后重试");
    }
  }

  function finishSession(): void {
    const { marked, mastered, unknown } = markedCounts();
    summaryTotal.textContent = String(queue.length);
    summaryMarked.textContent = String(marked);
    summaryMastered.textContent = String(mastered);
    summaryUnknown.textContent = String(unknown);
    summaryFavorite.textContent = String(queue.filter((entry) => entry.favorite).length);
    clearSavedSession();
    showView("summary");
  }

  async function startSession(
    bookId: string,
    filter: StudyFilter,
    resume?: SavedStudySession,
  ): Promise<void> {
    let entries: WordEntry[];
    try {
      entries = await listEntriesForBook(
        books.find((book) => book.id === bookId) ?? {
          id: bookId,
        },
      );
    } catch (error) {
      console.error("Failed to load study entries", error);
      showToast("加载单词失败，请稍后重试");
      return;
    }
    entryCache.clear();
    for (const entry of entries) {
      entryCache.set(entry.id, entry);
    }

    const book = books.find((item) => item.id === bookId);
    sessionBookId = bookId;
    sessionBookName = book?.name ?? "单词本";
    sessionFilter = filter;

    if (resume) {
      queue = resume.queueIds
        .map((id) => entryCache.get(id))
        .filter((entry): entry is WordEntry => entry !== undefined);
      marks = { ...resume.marks };
      index = Math.min(Math.max(resume.index, 0), Math.max(queue.length - 1, 0));
    } else {
      queue = buildStudyQueue(entries, filter);
      marks = {};
      index = 0;
    }

    if (queue.length === 0) {
      sessionBookId = null;
      clearSavedSession();
      showToast("该范围下没有单词，换个筛选范围试试");
      await refreshSetup();
      return;
    }

    sessionTitle.textContent = sessionBookName;
    sessionMeta.textContent = `筛选：${STUDY_FILTER_LABEL[filter]} · 共 ${queue.length} 个单词`;
    showView("session");
    persistSession();
    renderCard();
  }

  function quitSession(): void {
    persistSession();
    showView("setup");
    void refreshSetup();
    showToast("进度已保存，下次可继续背诵");
  }

  /* ------------------------------ Events ------------------------------ */

  bookSelect.addEventListener("change", () => void refreshFilterCounts());
  filterSelect.addEventListener("change", () => void refreshFilterCounts());

  startBtn.addEventListener("click", () => {
    const bookId = bookSelect.value;
    if (!bookId) {
      showToast("请先选择单词本");
      return;
    }
    void startSession(bookId, filterSelect.value as StudyFilter);
  });

  resumeBtn.addEventListener("click", () => {
    const saved = loadSavedSession();
    if (!saved) {
      refreshResumeButton();
      return;
    }
    // startSession re-reads the book's entries and maps the saved queue ids
    // onto fresh copies, so edits/deletions since saving are reflected.
    void startSession(saved.bookId, saved.filter, saved);
  });

  card.addEventListener("click", flipCard);
  card.addEventListener("keydown", (event) => {
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      flipCard();
    }
  });

  markUnknownBtn.addEventListener("click", () => void markCurrent("unknown"));
  markMasteredBtn.addEventListener("click", () => void markCurrent("mastered"));
  favoriteBtn.addEventListener("click", () => void toggleCurrentFavorite());
  getElement<HTMLButtonElement>("#study-quit-btn").addEventListener("click", quitSession);

  prevBtn.addEventListener("click", () => {
    if (index > 0) {
      index -= 1;
      persistSession();
      renderCard();
    }
  });
  nextBtn.addEventListener("click", () => void advance());

  getElement<HTMLButtonElement>("#study-restart-btn").addEventListener("click", () => {
    if (sessionBookId) {
      if (books.some((book) => book.id === sessionBookId)) {
        bookSelect.value = sessionBookId;
      }
      filterSelect.value = sessionFilter;
      void startSession(sessionBookId, sessionFilter);
    }
  });
  getElement<HTMLButtonElement>("#study-back-btn").addEventListener("click", () => {
    showView("setup");
    void refreshSetup();
  });

  // Keyboard navigation while studying (not while typing in a field).
  document.addEventListener("keydown", (event) => {
    if (sessionView.hidden) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest("input, textarea, select")) {
      return;
    }
    if (event.key === "ArrowRight") {
      void advance();
    } else if (event.key === "ArrowLeft" && index > 0) {
      index -= 1;
      persistSession();
      renderCard();
    }
  });

  window.addEventListener("hashchange", () => {
    if (window.location.hash.replace(/^#/, "") === "study" && sessionView.hidden) {
      void refreshSetup();
    }
  });

  void refreshSetup();
}
