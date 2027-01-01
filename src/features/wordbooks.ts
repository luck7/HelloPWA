import {
  createEntry,
  deleteEntries,
  deleteEntry,
  deleteWordbook,
  listEntriesForBook,
  listWordbooksWithStats,
  setEntryFavorite,
  setEntryMastery,
  updateEntry,
  updateWordbook,
  type WordbookWithStats,
} from "../db/repositories";
import type { Mastery, Sense, Wordbook, WordEntry } from "../db/schema";
import {
  entryMatchesQuery,
  flattenDefinitions,
  flattenDefinitionsZh,
  isEnrichable,
  needsTranslation,
  primaryPhonetic,
  senseDefinitionsZh,
  sortEntries,
  splitLines,
  type EntrySortMode,
} from "../domain/entries";
import { pageNumbers, paginate, type PagedResult } from "../domain/paging";
import { normalizeHeadword } from "../domain/text";
import {
  enrichEntries,
  selectEnrichTargets,
  selectTranslationTargets,
  translateEntries,
  type EnrichMode,
} from "../services/enrichment";
import { showToast } from "../ui/toast";
import { initImportPanel } from "./importPanel";

/** localStorage key remembering which wordbook is currently open. */
const CURRENT_BOOK_KEY = "easy-vocab:currentWordbookId";

/** localStorage key remembering the chosen entry-list page size. */
const ENTRY_PAGE_SIZE_KEY = "easy-vocab:entryPageSize";

/** Page-size choices offered above the entry list pager. */
const ENTRY_PAGE_SIZE_OPTIONS: readonly number[] = [10, 20, 50, 100];
const DEFAULT_ENTRY_PAGE_SIZE = 20;

/** The currently open wordbook id remembered from the 单词本 panel (for 背单词 defaults). */
export function getStoredCurrentWordbookId(): string | null {
  try {
    return window.localStorage.getItem(CURRENT_BOOK_KEY);
  } catch {
    return null;
  }
}

const MASTERY_LABEL: Record<Mastery, string> = {
  new: "未学习",
  mastered: "熟记",
  unknown: "陌生",
};

const ENRICH_LABEL: Record<Exclude<WordEntry["enrichStatus"], "done">, string> = {
  pending: "待补全",
  "not-found": "未找到",
  failed: "补全失败",
};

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

function makeButton(text: string, className: string, onClick: () => void): HTMLButtonElement {
  const button = createElement("button", className, text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败，请稍后重试";
}

/**
 * Wire up the 单词本 panel (M1): wordbook CRUD + current-book switching,
 * manual entry CRUD, search/sort and multi-select batch deletion.
 * All mutations go straight to IndexedDB and the UI re-renders from it.
 */
export async function initWordbooksPanel(): Promise<void> {
  const statusText = getElement<HTMLElement>("#wordbook-count");
  const settingsDataInfo = getElement<HTMLElement>("#settings-data-info");
  const wordbookSearch = getElement<HTMLInputElement>("#wordbook-search");
  const wordbookList = getElement<HTMLElement>("#wordbook-list");
  const wordbookEmpty = getElement<HTMLElement>("#wordbook-empty");
  const currentSection = getElement<HTMLElement>("#current-book-section");
  const currentBookName = getElement<HTMLElement>("#current-book-name");
  const currentBookMeta = getElement<HTMLElement>("#current-book-meta");
  const entrySearch = getElement<HTMLInputElement>("#entry-search");
  const entrySort = getElement<HTMLSelectElement>("#entry-sort");
  const entryList = getElement<HTMLElement>("#entry-list");
  const entryEmpty = getElement<HTMLElement>("#entry-empty");
  const entryListView = getElement<HTMLElement>("#entry-list-view");
  const entryDetail = getElement<HTMLElement>("#entry-detail");
  const entryDetailCard = getElement<HTMLElement>("#entry-detail-card");
  const detailBackBtn = getElement<HTMLButtonElement>("#entry-detail-back");
  const entryPagination = getElement<HTMLElement>("#entry-pagination");
  const entryPageSizeSelect = getElement<HTMLSelectElement>("#entry-page-size");
  const entryPrevPageBtn = getElement<HTMLButtonElement>("#entry-prev-page");
  const entryNextPageBtn = getElement<HTMLButtonElement>("#entry-next-page");
  const entryPageNumbers = getElement<HTMLElement>("#entry-page-numbers");
  const entryPageInfo = getElement<HTMLElement>("#entry-page-info");
  const selectAll = getElement<HTMLInputElement>("#select-all-entries");
  const favoriteOnlyToggle = getElement<HTMLInputElement>("#favorite-only-toggle");
  const batchBar = getElement<HTMLElement>("#batch-bar");
  const batchCount = getElement<HTMLElement>("#batch-count");

  const newEntryBtn = getElement<HTMLButtonElement>("#new-entry-btn");
  const wordbookDialog = getElement<HTMLDialogElement>("#wordbook-dialog");
  const wordbookForm = getElement<HTMLFormElement>("#wordbook-form");
  const wordbookDialogTitle = getElement<HTMLElement>("#wordbook-dialog-title");
  const wordbookNameInput = getElement<HTMLInputElement>("#wordbook-name");
  const wordbookDescriptionInput = getElement<HTMLInputElement>("#wordbook-description");

  const entryDialog = getElement<HTMLDialogElement>("#entry-dialog");
  const entryForm = getElement<HTMLFormElement>("#entry-form");
  const entryDialogTitle = getElement<HTMLElement>("#entry-dialog-title");
  const headwordInput = getElement<HTMLInputElement>("#entry-headword");
  const sensesContainer = getElement<HTMLElement>("#entry-senses");
  const noteInput = getElement<HTMLTextAreaElement>("#entry-note");
  const enrichBtn = getElement<HTMLButtonElement>("#enrich-btn");
  const retryNotfoundBtn = getElement<HTMLButtonElement>("#retry-notfound-btn");
  const enrichStatusText = getElement<HTMLElement>("#enrich-status");

  const confirmDialog = getElement<HTMLDialogElement>("#confirm-dialog");
  const confirmTitle = getElement<HTMLElement>("#confirm-title");
  const confirmMessage = getElement<HTMLElement>("#confirm-message");
  const confirmOk = getElement<HTMLButtonElement>("#confirm-ok");

  /* ------------------------------ State ------------------------------ */

  let books: WordbookWithStats[] = [];
  let entriesCache: WordEntry[] = [];
  let currentId: string | null = null;
  try {
    currentId = window.localStorage.getItem(CURRENT_BOOK_KEY);
  } catch {
    currentId = null;
  }
  let bookQuery = "";
  let query = "";
  let favoriteOnly = false;
  let sort: EntrySortMode = "headword";
  let pageSize = loadEntryPageSize();
  let currentPage = 1;
  /** Entry to jump to on the next render (just created/edited), if visible. */
  let revealEntryId: string | null = null;
  /** Rows on the page currently rendered (drives 全选本页). */
  let currentPageEntries: WordEntry[] = [];
  /** Entry shown in the detail view, or null when the list view is active. */
  let detailEntryId: string | null = null;
  const selectedIds = new Set<string>();
  let editingWordbookId: string | null = null;
  let editingEntryId: string | null = null;
  let confirmResolver: ((confirmed: boolean) => void) | null = null;

  function loadEntryPageSize(): number {
    try {
      const stored = Number(window.localStorage.getItem(ENTRY_PAGE_SIZE_KEY));
      return ENTRY_PAGE_SIZE_OPTIONS.includes(stored) ? stored : DEFAULT_ENTRY_PAGE_SIZE;
    } catch {
      return DEFAULT_ENTRY_PAGE_SIZE;
    }
  }

  function persistCurrent(): void {
    try {
      if (currentId) {
        window.localStorage.setItem(CURRENT_BOOK_KEY, currentId);
      } else {
        window.localStorage.removeItem(CURRENT_BOOK_KEY);
      }
    } catch {
      // Storage may be unavailable (private mode); current book is best-effort.
    }
  }

  function currentBook(): WordbookWithStats | undefined {
    return books.find((item) => item.wordbook.id === currentId);
  }

  function visibleEntries(): WordEntry[] {
    const filtered = entriesCache.filter(
      (entry) => entryMatchesQuery(entry, query) && (!favoriteOnly || entry.favorite),
    );
    return sortEntries(filtered, sort);
  }

  const importPanel = initImportPanel({
    getCurrentBook: () => {
      const current = currentBook();
      return current
        ? {
            id: current.wordbook.id,
            name: current.wordbook.name,
            systemKind: current.wordbook.systemKind,
          }
        : null;
    },
    onImported: () => refresh(),
  });

  /* --------------------------- Dialog helpers --------------------------- */

  function openDialog(dialog: HTMLDialogElement, focusTarget?: HTMLElement): void {
    if (!dialog.open) {
      dialog.showModal();
    }
    focusTarget?.focus();
  }

  function askConfirm(title: string, message: string): Promise<boolean> {
    confirmTitle.textContent = title;
    confirmMessage.textContent = message;
    const result = new Promise<boolean>((resolve) => {
      confirmResolver = resolve;
    });
    openDialog(confirmDialog, confirmOk);
    return result;
  }

  function settleConfirm(confirmed: boolean): void {
    confirmDialog.close();
    confirmResolver?.(confirmed);
    confirmResolver = null;
  }

  confirmOk.addEventListener("click", () => settleConfirm(true));
  getElement<HTMLButtonElement>("#confirm-cancel").addEventListener("click", () =>
    settleConfirm(false),
  );
  confirmDialog.addEventListener("cancel", () => {
    confirmResolver?.(false);
    confirmResolver = null;
  });

  /* ------------------------------ Rendering ------------------------------ */

  function renderWordbookList(): void {
    const normalizedQuery = normalizeHeadword(bookQuery);
    const visible = normalizedQuery
      ? books.filter((item) => normalizeHeadword(item.wordbook.name).includes(normalizedQuery))
      : books;

    wordbookList.replaceChildren();
    for (const item of visible) {
      const { wordbook, entryCount, unmasteredCount } = item;
      const isCurrent = wordbook.id === currentId;
      const card = createElement("article", `wordbook-card${isCurrent ? " is-current" : ""}`);

      const top = createElement("div", "wb-top");
      const nameHeading = createElement("h3", "wb-name");
      const nameButton = makeButton(
        wordbook.name,
        "wb-name-btn",
        () => void openWordbook(wordbook.id),
      );
      nameButton.title = isCurrent ? "当前单词本" : `打开「${wordbook.name}」`;
      if (isCurrent) {
        nameButton.setAttribute("aria-current", "true");
      }
      nameHeading.append(nameButton);
      top.append(nameHeading);
      if (isCurrent) {
        top.append(createElement("span", "current-badge", "当前"));
      }
      if (wordbook.systemKind) {
        top.append(createElement("span", "current-badge system-badge", "系统"));
      }
      card.append(top);

      card.append(
        createElement("p", "wb-meta", `${entryCount} 个词条 · 未熟记 ${unmasteredCount}`),
      );
      if (wordbook.description) {
        card.append(createElement("p", "wb-desc", wordbook.description));
      }

      if (!wordbook.systemKind) {
        const actions = createElement("div", "card-actions");
        actions.append(
          makeButton("重命名", "button button-secondary button-sm", () =>
            openWordbookDialog(wordbook),
          ),
          makeButton("删除", "button button-danger button-sm", () => void removeWordbook(item)),
        );
        card.append(actions);
      }
      wordbookList.append(card);
    }

    const showEmpty = visible.length === 0;
    wordbookEmpty.hidden = !showEmpty;
    if (showEmpty) {
      const heading = wordbookEmpty.querySelector("h2");
      const hint = wordbookEmpty.querySelector("p");
      if (heading) {
        heading.textContent = books.length === 0 ? "暂无单词本" : "没有匹配的单词本";
      }
      if (hint) {
        hint.textContent =
          books.length === 0
            ? "点击「新建单词本」创建第一本单词本，例如「四级核心词汇」。文本批量导入将在后续阶段（M2）提供。"
            : "换个关键词试试，或清除搜索。";
      }
    }
  }

  function renderEntries(): void {
    const visible = visibleEntries();
    if (revealEntryId) {
      const index = visible.findIndex((entry) => entry.id === revealEntryId);
      if (index >= 0) {
        currentPage = Math.floor(index / pageSize) + 1;
      }
      revealEntryId = null;
    }
    const paged = paginate(visible, currentPage, pageSize);
    currentPage = paged.page;
    currentPageEntries = paged.items;

    entryList.replaceChildren();
    for (const entry of paged.items) {
      entryList.append(renderEntryRow(entry));
    }

    const showEmpty = visible.length === 0;
    entryEmpty.hidden = !showEmpty;
    if (showEmpty) {
      const heading = entryEmpty.querySelector("h2");
      const hint = entryEmpty.querySelector("p");
      if (heading) {
        heading.textContent = entriesCache.length === 0 ? "这个单词本还是空的" : "没有匹配的词条";
      }
      if (hint) {
        hint.textContent =
          entriesCache.length === 0
            ? "点击「新增单词」手工添加第一条，或在 M2 阶段通过文本文件/剪贴板批量导入。"
            : "换个关键词试试，或清除搜索。";
      }
    }

    // Batch bar + select-all state (select-all covers the current page only).
    batchBar.hidden = selectedIds.size === 0;
    batchCount.textContent = `已选 ${selectedIds.size} 个`;
    const selectedOnPage = paged.items.filter((entry) => selectedIds.has(entry.id)).length;
    selectAll.checked = paged.items.length > 0 && selectedOnPage === paged.items.length;
    selectAll.indeterminate = selectedOnPage > 0 && selectedOnPage < paged.items.length;

    renderPagination(paged);
  }

  function goToEntryPage(page: number): void {
    currentPage = page;
    renderEntries();
    entryList.scrollIntoView({ block: "start" });
  }

  function renderPagination(paged: PagedResult<WordEntry>): void {
    const hasItems = paged.totalItems > 0;
    entryPagination.hidden = !hasItems;
    entryPageNumbers.replaceChildren();
    if (!hasItems) {
      entryPageInfo.textContent = "";
      return;
    }
    entryPrevPageBtn.disabled = paged.page <= 1;
    entryNextPageBtn.disabled = paged.page >= paged.totalPages;
    entryPageInfo.textContent = `第 ${paged.page} / ${paged.totalPages} 页 · 共 ${paged.totalItems} 个词条`;
    for (const item of pageNumbers(paged.page, paged.totalPages)) {
      if (item === "ellipsis") {
        entryPageNumbers.append(createElement("span", "page-ellipsis", "…"));
        continue;
      }
      const button = makeButton(
        String(item),
        `button button-secondary button-sm page-number-btn${item === paged.page ? " is-current" : ""}`,
        () => goToEntryPage(item),
      );
      button.setAttribute("aria-label", `第 ${item} 页`);
      if (item === paged.page) {
        button.setAttribute("aria-current", "page");
        button.disabled = true;
      }
      entryPageNumbers.append(button);
    }
  }

  function makeFavoriteButton(entry: WordEntry): HTMLButtonElement {
    const favButton = makeButton(
      entry.favorite ? "★" : "☆",
      "fav-toggle-btn",
      () => void toggleEntryFavorite(entry),
    );
    favButton.classList.toggle("is-favorite", entry.favorite);
    favButton.title = entry.favorite ? "取消收藏" : "收藏";
    favButton.setAttribute("aria-label", entry.favorite ? "取消收藏" : "收藏");
    favButton.setAttribute("aria-pressed", String(entry.favorite));
    return favButton;
  }

  function makeStatusBadge(entry: WordEntry): HTMLElement | null {
    if (entry.enrichStatus !== "done") {
      const badge = createElement("span", "enrich-badge", ENRICH_LABEL[entry.enrichStatus]);
      badge.dataset.status = entry.enrichStatus;
      return badge;
    }
    if (needsTranslation(entry)) {
      const badge = createElement("span", "enrich-badge", "缺中文释义");
      badge.dataset.status = "zh-pending";
      return badge;
    }
    return null;
  }

  function makeMasterySelect(entry: WordEntry): HTMLSelectElement {
    const masterySelect = createElement("select", "mastery-select");
    masterySelect.setAttribute("aria-label", `「${entry.headword}」的熟记状态`);
    masterySelect.title = "熟记状态";
    for (const value of ["new", "mastered", "unknown"] as const) {
      const option = createElement("option", undefined, MASTERY_LABEL[value]);
      option.value = value;
      masterySelect.append(option);
    }
    masterySelect.value = entry.mastery;
    masterySelect.addEventListener("change", () => {
      const value = masterySelect.value as Mastery;
      if (value === entry.mastery) {
        return;
      }
      void (async () => {
        try {
          await setEntryMastery(entry.id, value);
          showToast(`「${entry.headword}」已标记为${MASTERY_LABEL[value]}`);
        } catch (error) {
          showToast(errorMessage(error));
        }
        await refresh();
      })();
    });
    return masterySelect;
  }

  function renderEntryRow(entry: WordEntry): HTMLElement {
    const isSelected = selectedIds.has(entry.id);
    const row = createElement("div", `entry-row${isSelected ? " is-selected" : ""}`);
    const top = createElement("div", "entry-card-top");

    const checkLabel = createElement("label", "entry-check");
    const checkbox = createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = isSelected;
    checkbox.setAttribute("aria-label", `选择词条 ${entry.headword}`);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        selectedIds.add(entry.id);
      } else {
        selectedIds.delete(entry.id);
      }
      void refresh();
    });
    checkLabel.append(checkbox);
    top.append(checkLabel);

    const main = createElement("div", "entry-main");
    const head = createElement("div", "entry-head");
    const wordButton = makeButton(entry.headword, "entry-word-link", () =>
      openEntryDetail(entry.id),
    );
    wordButton.title = `查看「${entry.headword}」的详细内容`;
    head.append(wordButton, makeFavoriteButton(entry));
    const phonetic = primaryPhonetic(entry);
    if (phonetic) {
      head.append(createElement("span", "entry-phonetic", phonetic));
    }
    for (const pos of [...new Set(entry.senses.map((s) => s.partOfSpeech).filter(Boolean))]) {
      head.append(createElement("span", "entry-pos", pos));
    }
    main.append(head);

    const allDefinitions = flattenDefinitions(entry);
    const zhDefinitions = flattenDefinitionsZh(entry);
    if (zhDefinitions.length > 0) {
      const zhText = zhDefinitions.slice(0, 3).join("；") + (zhDefinitions.length > 3 ? " …" : "");
      main.append(createElement("p", "entry-defs", zhText));
      if (allDefinitions.length > 0) {
        const enText =
          allDefinitions.slice(0, 2).join("；") + (allDefinitions.length > 2 ? " …" : "");
        main.append(createElement("p", "entry-defs-en", enText));
      }
    } else {
      const defsText =
        allDefinitions.length > 0
          ? allDefinitions.slice(0, 3).join("；") + (allDefinitions.length > 3 ? " …" : "")
          : "暂无释义";
      main.append(createElement("p", "entry-defs", defsText));
    }
    if (entry.note) {
      main.append(createElement("p", "entry-note", `笔记：${entry.note}`));
    }
    top.append(main);

    const statusBadge = makeStatusBadge(entry);
    if (statusBadge) {
      top.append(statusBadge);
    }

    top.append(makeMasterySelect(entry));

    const actions = createElement("div", "row-actions");
    if (isEnrichable(entry) || needsTranslation(entry)) {
      actions.append(
        makeButton("补全", "button button-primary button-sm", () => void enrichSingleEntry(entry)),
      );
    }
    actions.append(
      makeButton("编辑", "button button-secondary button-sm", () => openEntryDialog(entry)),
      makeButton("删除", "button button-danger button-sm", () => void removeEntry(entry)),
    );
    row.append(top, actions);
    return row;
  }

  function openEntryDetail(entryId: string): void {
    detailEntryId = entryId;
    renderDetailView();
    entryDetail.scrollIntoView({ block: "start" });
  }

  function renderDetailView(): void {
    const entry = detailEntryId
      ? entriesCache.find((item) => item.id === detailEntryId)
      : undefined;
    if (detailEntryId && !entry) {
      // The entry was deleted (or left this collection) — back to the list.
      detailEntryId = null;
    }
    const open = entry !== undefined;
    entryListView.hidden = open;
    entryDetail.hidden = !open;
    if (!entry) {
      return;
    }

    entryDetailCard.replaceChildren();

    const titleRow = createElement("div", "detail-title-row");
    titleRow.append(createElement("h3", "detail-word", entry.headword));
    titleRow.append(makeFavoriteButton(entry));
    const phonetic = primaryPhonetic(entry);
    if (phonetic) {
      titleRow.append(createElement("span", "entry-phonetic", phonetic));
    }
    for (const pos of [...new Set(entry.senses.map((s) => s.partOfSpeech).filter(Boolean))]) {
      titleRow.append(createElement("span", "entry-pos", pos));
    }
    entryDetailCard.append(titleRow);

    const controls = createElement("div", "detail-controls");
    controls.append(createElement("span", "detail-controls-label", "学习状态"));
    controls.append(makeMasterySelect(entry));
    const badge = makeStatusBadge(entry);
    if (badge) {
      controls.append(badge);
    }
    entryDetailCard.append(controls);

    if (entry.senses.length === 0) {
      entryDetailCard.append(
        createElement(
          "p",
          "study-no-info",
          "暂无释义信息。联网后可点击下方「补全」补全词性、音标与释义，或点「编辑词条」手工填写。",
        ),
      );
    } else {
      for (const sense of entry.senses) {
        const block = createElement("div", "study-sense");
        const senseHead = createElement("div", "study-sense-head");
        if (sense.partOfSpeech) {
          senseHead.append(createElement("span", "entry-pos", sense.partOfSpeech));
        }
        if (sense.phonetic) {
          senseHead.append(createElement("span", "entry-phonetic", sense.phonetic));
        }
        if (senseHead.childNodes.length > 0) {
          block.append(senseHead);
        }

        const zhList = senseDefinitionsZh(sense).filter(Boolean);
        const enList = sense.definitions;
        const addList = (items: string[], className: string) => {
          if (items.length === 0) {
            return;
          }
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
        entryDetailCard.append(block);
      }
    }

    if (entry.note) {
      entryDetailCard.append(createElement("p", "entry-note", `笔记：${entry.note}`));
    }

    const formatDate = (timestamp: number) =>
      new Date(timestamp).toLocaleDateString("zh-CN", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
    entryDetailCard.append(
      createElement(
        "p",
        "detail-meta",
        `${entry.source === "manual" ? "手工添加" : "导入"} · 创建于 ${formatDate(entry.createdAt)} · 更新于 ${formatDate(entry.updatedAt)}`,
      ),
    );

    const actions = createElement("div", "detail-actions");
    if (isEnrichable(entry) || needsTranslation(entry)) {
      actions.append(
        makeButton("补全", "button button-primary button-sm", () => void enrichSingleEntry(entry)),
      );
    }
    actions.append(
      makeButton("编辑词条", "button button-secondary button-sm", () => openEntryDialog(entry)),
      makeButton("删除词条", "button button-danger button-sm", () => void removeEntry(entry)),
    );
    entryDetailCard.append(actions);
  }

  function renderCurrentBook(): void {
    const current = currentBook();
    currentSection.hidden = !current;
    if (!current) {
      return;
    }
    currentBookName.textContent = current.wordbook.name;
    const isSystemBook = current.wordbook.systemKind !== undefined;
    newEntryBtn.disabled = isSystemBook;
    newEntryBtn.title = isSystemBook
      ? "收藏 / 熟记 / 陌生为系统单词本，内容按标记自动汇总，请切换到普通单词本新增"
      : "";
    const desc = current.wordbook.description ? ` · ${current.wordbook.description}` : "";
    currentBookMeta.textContent = `共 ${current.entryCount} 个词条 · 未熟记 ${current.unmasteredCount} · 熟记 ${current.entryCount - current.unmasteredCount}${desc}`;
    renderEnrichBar();
    renderEntries();
    renderDetailView();
  }

  let enriching = false;

  function renderEnrichBar(): void {
    const pendingTargets = selectEnrichTargets(entriesCache, "pending");
    const notFoundTargets = selectEnrichTargets(entriesCache, "retry-not-found");
    const translationTargets = selectTranslationTargets(entriesCache);
    const totalTargets = pendingTargets.length + translationTargets.length;
    enrichBtn.textContent = totalTargets > 0 ? `联网补全（${totalTargets}）` : "联网补全词条";
    enrichBtn.title =
      pendingTargets.length > 0 && translationTargets.length > 0
        ? `补全 ${pendingTargets.length} 个词条信息，并为 ${translationTargets.length} 个词条补上中文释义`
        : "";
    enrichBtn.disabled = enriching || totalTargets === 0;
    retryNotfoundBtn.hidden = notFoundTargets.length === 0;
    retryNotfoundBtn.textContent = `重新查询未找到（${notFoundTargets.length}）`;
    retryNotfoundBtn.disabled = enriching;
    if (!enriching) {
      if (!navigator.onLine) {
        enrichStatusText.textContent = "当前离线，联网后可补全词条信息";
      } else if (
        pendingTargets.length === 0 &&
        notFoundTargets.length === 0 &&
        selectTranslationTargets(entriesCache).length === 0
      ) {
        enrichStatusText.textContent = entriesCache.length > 0 ? "词条信息已完整" : "";
      } else {
        enrichStatusText.textContent = "";
      }
    }
  }

  function summarizeEnrichment(summary: {
    done: number;
    cached: number;
    notFound: number;
    failed: number;
    skipped: number;
  }): string {
    const parts: string[] = [];
    if (summary.done > 0) parts.push(`成功 ${summary.done}`);
    if (summary.cached > 0) parts.push(`使用缓存 ${summary.cached}`);
    if (summary.notFound > 0) parts.push(`未找到 ${summary.notFound}`);
    if (summary.failed > 0) parts.push(`失败 ${summary.failed}`);
    if (summary.skipped > 0) parts.push(`跳过 ${summary.skipped}`);
    return parts.length > 0 ? `补全完成：${parts.join("，")}` : "没有可补全的词条";
  }

  async function runEnrichment(mode: EnrichMode): Promise<void> {
    if (enriching) {
      return;
    }
    if (!navigator.onLine) {
      showToast("当前离线，联网后可补全词条信息");
      return;
    }
    const enrichTargets = selectEnrichTargets(entriesCache, mode);
    // Merged into 联网补全： entries with English senses but no Chinese ones
    // are translated in the same run (disjoint from enrichTargets).
    const translationTargets = selectTranslationTargets(entriesCache);
    const total = enrichTargets.length + translationTargets.length;
    if (total === 0) {
      showToast("没有可补全的词条");
      return;
    }
    enriching = true;
    renderEnrichBar();
    enrichStatusText.textContent = `正在补全 0/${total}…`;
    try {
      const emptySummary = { done: 0, cached: 0, notFound: 0, failed: 0, skipped: 0 };
      const summary =
        enrichTargets.length > 0
          ? await enrichEntries(enrichTargets, {
              onProgress: (processedCount) => {
                enrichStatusText.textContent = `正在补全词条信息 ${processedCount}/${total}…`;
              },
            })
          : emptySummary;
      const translateSummary =
        translationTargets.length > 0
          ? await translateEntries(translationTargets, {
              onProgress: (processedCount) => {
                enrichStatusText.textContent = `正在补全中文释义 ${
                  enrichTargets.length + processedCount
                }/${total}…`;
              },
            })
          : { translatedEntries: 0, translatedLines: 0, failedLines: 0, skipped: 0 };

      let message = enrichTargets.length > 0 ? summarizeEnrichment(summary) : "";
      if (translateSummary.translatedLines > 0) {
        message += `${message ? "；" : "补全完成："}中文释义 ${translateSummary.translatedLines} 条`;
      }
      if (translateSummary.failedLines > 0) {
        message += `${message ? "；" : "补全完成："}中文翻译失败 ${translateSummary.failedLines} 条可稍后重试`;
      }
      if (!message) {
        message = "没有可补全的词条";
      }
      enrichStatusText.textContent = message;
      showToast(message);
    } catch (error) {
      console.error("Enrichment failed", error);
      enrichStatusText.textContent = "补全失败，请稍后重试";
      showToast("补全失败，请稍后重试");
    } finally {
      enriching = false;
      await refresh();
    }
  }

  async function enrichSingleEntry(entry: WordEntry): Promise<void> {
    if (enriching) {
      return;
    }
    if (!navigator.onLine) {
      showToast("当前离线，联网后可补全词条信息");
      return;
    }
    enriching = true;
    renderEnrichBar();
    const enrichable = isEnrichable(entry);
    enrichStatusText.textContent = enrichable
      ? `正在补全「${entry.headword}」…`
      : `正在补全「${entry.headword}」的中文释义…`;
    try {
      let message: string;
      if (enrichable) {
        const summary = await enrichEntries([entry]);
        message =
          summary.done + summary.cached > 0
            ? `「${entry.headword}」补全完成`
            : summary.notFound > 0
              ? `「${entry.headword}」未在词典中找到，可手工填写`
              : `「${entry.headword}」补全失败，请稍后重试`;
      } else {
        const summary = await translateEntries([entry]);
        message =
          summary.translatedLines > 0
            ? `「${entry.headword}」中文释义已补全（${summary.translatedLines} 条）`
            : `「${entry.headword}」中文翻译失败，请稍后重试`;
      }
      enrichStatusText.textContent = message;
      showToast(message);
    } catch (error) {
      console.error("Enrichment failed", error);
      showToast(`「${entry.headword}」补全失败，请稍后重试`);
    } finally {
      enriching = false;
      await refresh();
    }
  }

  function renderStatusTexts(): void {
    const totalEntries = books.reduce((sum, item) => sum + item.entryCount, 0);
    statusText.textContent =
      books.length === 0
        ? "本地数据库已就绪，暂无单词本。"
        : `本地数据库已就绪，共有 ${books.length} 个单词本，${totalEntries} 个词条。`;
    settingsDataInfo.textContent = `${books.length} 个单词本 · ${totalEntries} 个词条`;
  }

  function renderAll(): void {
    renderWordbookList();
    renderCurrentBook();
    renderStatusTexts();
    importPanel.syncTarget();
  }

  /* ------------------------------ Data flow ------------------------------ */

  async function refresh(): Promise<void> {
    try {
      books = await listWordbooksWithStats();
      if (!books.some((item) => item.wordbook.id === currentId)) {
        // Default to an ordinary book; system books are opened explicitly.
        currentId = books.find((item) => !item.wordbook.systemKind)?.wordbook.id ?? null;
        selectedIds.clear();
        currentPage = 1;
        revealEntryId = null;
        detailEntryId = null;
        persistCurrent();
      }
      const current = currentBook();
      entriesCache = current ? await listEntriesForBook(current.wordbook) : [];
      const entryIds = new Set(entriesCache.map((entry) => entry.id));
      for (const id of [...selectedIds]) {
        if (!entryIds.has(id)) {
          selectedIds.delete(id);
        }
      }
      sort = (entrySort.value as EntrySortMode) || "headword";
      renderAll();
    } catch (error) {
      console.error("Failed to load wordbooks", error);
      statusText.textContent = "本地数据库加载失败，数据将无法保存。";
      settingsDataInfo.textContent = "加载失败";
    }
  }

  async function openWordbook(id: string): Promise<void> {
    if (id === currentId) {
      return;
    }
    currentId = id;
    selectedIds.clear();
    query = "";
    entrySearch.value = "";
    currentPage = 1;
    revealEntryId = null;
    detailEntryId = null;
    persistCurrent();
    await refresh();
    showToast("已切换单词本");
  }

  /* --------------------------- Wordbook actions --------------------------- */

  function openWordbookDialog(wordbook: Wordbook | null): void {
    editingWordbookId = wordbook?.id ?? null;
    wordbookDialogTitle.textContent = wordbook ? "重命名单词本" : "新建单词本";
    wordbookNameInput.value = wordbook?.name ?? "";
    wordbookDescriptionInput.value = wordbook?.description ?? "";
    openDialog(wordbookDialog, wordbookNameInput);
  }

  async function removeWordbook(item: WordbookWithStats): Promise<void> {
    const { wordbook, entryCount } = item;
    const confirmed = await askConfirm(
      "删除单词本",
      `确定删除「${wordbook.name}」吗？其中的 ${entryCount} 个词条将一并删除，此操作不可恢复。`,
    );
    if (!confirmed) {
      return;
    }
    try {
      await deleteWordbook(wordbook.id);
      showToast(`已删除单词本「${wordbook.name}」`);
    } catch (error) {
      console.error("Failed to delete wordbook", error);
      showToast(errorMessage(error));
    }
    await refresh();
  }

  /* ----------------------------- Entry actions ----------------------------- */

  let senseFieldCounter = 0;

  function senseField(
    parent: HTMLElement,
    labelText: string,
    kind: "input" | "textarea",
    value: string,
    className: string,
    placeholder: string,
  ): HTMLInputElement | HTMLTextAreaElement {
    senseFieldCounter += 1;
    const fieldId = `sense-field-${senseFieldCounter}`;
    const fieldWrapper = createElement("div", "form-field");
    const label = createElement("label", undefined, labelText);
    label.htmlFor = fieldId;
    const field =
      kind === "input"
        ? createElement("input", `input ${className}`)
        : createElement("textarea", `input ${className}`);
    field.id = fieldId;
    field.setAttribute("placeholder", placeholder);
    field.value = value;
    if (kind === "textarea") {
      (field as HTMLTextAreaElement).rows = 3;
    }
    fieldWrapper.append(label, field);
    parent.append(fieldWrapper);
    return field;
  }

  function createSenseBlock(sense?: Sense): HTMLElement {
    const block = createElement("div", "sense-block");
    const blockHead = createElement("div", "sense-head");
    blockHead.append(createElement("span", "sense-title", "释义组"));
    blockHead.append(
      makeButton("删除该组", "button button-danger button-sm", () => block.remove()),
    );
    block.append(blockHead);

    const row = createElement("div", "form-row");
    block.append(row);
    senseField(row, "词性", "input", sense?.partOfSpeech ?? "", "sense-pos", "例如：v. / 短语动词");
    senseField(row, "音标", "input", sense?.phonetic ?? "", "sense-phonetic", "例如：/teɪk ɒf/");
    senseField(
      block,
      "释义（每行一条）",
      "textarea",
      sense?.definitions.join("\n") ?? "",
      "sense-definitions",
      "例如：脱掉（衣服）",
    );
    senseField(
      block,
      "中文释义（每行一条，与英文释义按行对应）",
      "textarea",
      senseDefinitionsZh(
        sense ?? { partOfSpeech: "", phonetic: "", definitions: [], examples: [] },
      ).join("\n"),
      "sense-definitions-zh",
      "例如：起飞；离开",
    );
    senseField(
      block,
      "例句（每行一条）",
      "textarea",
      sense?.examples.join("\n") ?? "",
      "sense-examples",
      "例如：The plane took off on time.",
    );
    return block;
  }

  function resetSenseEditor(senses: readonly Sense[]): void {
    sensesContainer.replaceChildren();
    const initial: Array<Sense | undefined> = senses.length > 0 ? [...senses] : [undefined];
    for (const sense of initial) {
      sensesContainer.append(createSenseBlock(sense));
    }
  }

  function collectSenses(): Sense[] {
    const senses: Sense[] = [];
    for (const block of sensesContainer.querySelectorAll<HTMLElement>(".sense-block")) {
      const read = (selector: string) =>
        block.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)?.value ?? "";
      senses.push({
        partOfSpeech: read(".sense-pos"),
        phonetic: read(".sense-phonetic"),
        definitions: splitLines(read(".sense-definitions")),
        definitionsZh: splitLines(read(".sense-definitions-zh")),
        examples: splitLines(read(".sense-examples")),
      });
    }
    return senses;
  }

  function openEntryDialog(entry: WordEntry | null): void {
    editingEntryId = entry?.id ?? null;
    entryDialogTitle.textContent = entry ? "编辑词条" : "新增单词";
    headwordInput.value = entry?.headword ?? "";
    resetSenseEditor(entry?.senses ?? []);
    noteInput.value = entry?.note ?? "";
    openDialog(entryDialog, headwordInput);
  }

  async function toggleEntryFavorite(entry: WordEntry): Promise<void> {
    try {
      await setEntryFavorite(entry.id, !entry.favorite);
    } catch (error) {
      showToast(errorMessage(error));
      return;
    }
    await refresh();
  }

  async function removeEntry(entry: WordEntry): Promise<void> {
    const confirmed = await askConfirm(
      "删除词条",
      `确定删除「${entry.headword}」吗？此操作不可恢复。`,
    );
    if (!confirmed) {
      return;
    }
    try {
      await deleteEntry(entry.id);
      selectedIds.delete(entry.id);
      showToast(`已删除「${entry.headword}」`);
    } catch (error) {
      console.error("Failed to delete entry", error);
      showToast(errorMessage(error));
    }
    await refresh();
  }

  /* ------------------------------ Event wiring ------------------------------ */

  getElement<HTMLButtonElement>("#new-wordbook-btn").addEventListener("click", () =>
    openWordbookDialog(null),
  );
  wordbookSearch.addEventListener("input", () => {
    bookQuery = wordbookSearch.value;
    renderWordbookList();
  });
  getElement<HTMLButtonElement>("#wordbook-cancel").addEventListener("click", () =>
    wordbookDialog.close(),
  );
  wordbookForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void (async () => {
      try {
        if (editingWordbookId) {
          await updateWordbook(editingWordbookId, {
            name: wordbookNameInput.value,
            description: wordbookDescriptionInput.value,
          });
          showToast("单词本已更新");
        } else {
          const created = await (async () => {
            const { createWordbook } = await import("../db/repositories");
            return createWordbook(wordbookNameInput.value, wordbookDescriptionInput.value);
          })();
          currentId = created.id;
          currentPage = 1;
          revealEntryId = null;
          detailEntryId = null;
          persistCurrent();
          showToast(`已新建单词本「${created.name}」`);
        }
        wordbookDialog.close();
      } catch (error) {
        showToast(errorMessage(error));
        return;
      }
      await refresh();
    })();
  });

  getElement<HTMLButtonElement>("#entry-add-sense").addEventListener("click", () => {
    const block = createSenseBlock();
    sensesContainer.append(block);
    block.querySelector<HTMLInputElement>(".sense-pos")?.focus();
  });
  getElement<HTMLButtonElement>("#new-entry-btn").addEventListener("click", () =>
    openEntryDialog(null),
  );
  enrichBtn.addEventListener("click", () => void runEnrichment("pending"));
  retryNotfoundBtn.addEventListener("click", () => void runEnrichment("retry-not-found"));
  window.addEventListener("online", renderEnrichBar);
  window.addEventListener("offline", renderEnrichBar);
  entrySearch.addEventListener("input", () => {
    query = entrySearch.value;
    currentPage = 1;
    renderEntries();
  });
  entrySort.addEventListener("change", () => {
    sort = (entrySort.value as EntrySortMode) || "headword";
    currentPage = 1;
    renderEntries();
  });
  getElement<HTMLButtonElement>("#entry-cancel").addEventListener("click", () =>
    entryDialog.close(),
  );
  entryForm.addEventListener("submit", (event) => {
    event.preventDefault();
    void (async () => {
      if (!currentId) {
        showToast("请先选择单词本");
        return;
      }
      if (currentBook()?.wordbook.systemKind) {
        showToast("系统单词本按标记自动汇总，请切换到普通单词本新增");
        return;
      }
      const input = {
        headword: headwordInput.value,
        senses: collectSenses(),
        note: noteInput.value,
      };
      try {
        if (editingEntryId) {
          await updateEntry(editingEntryId, input);
          revealEntryId = editingEntryId;
          showToast("词条已更新");
        } else {
          const created = await createEntry(currentId, input);
          // Make the new entry visible wherever sorting placed it: clear
          // filters that could hide it and jump to its page on render.
          query = "";
          entrySearch.value = "";
          favoriteOnly = false;
          favoriteOnlyToggle.checked = false;
          revealEntryId = created.id;
          currentPage = 1;
          showToast(`已添加「${input.headword.trim()}」`);
        }
        entryDialog.close();
      } catch (error) {
        showToast(errorMessage(error));
        return;
      }
      await refresh();
    })();
  });

  favoriteOnlyToggle.addEventListener("change", () => {
    favoriteOnly = favoriteOnlyToggle.checked;
    currentPage = 1;
    renderEntries();
  });

  selectAll.addEventListener("change", () => {
    for (const entry of currentPageEntries) {
      if (selectAll.checked) {
        selectedIds.add(entry.id);
      } else {
        selectedIds.delete(entry.id);
      }
    }
    void refresh();
  });

  getElement<HTMLButtonElement>("#batch-delete-btn").addEventListener("click", () => {
    void (async () => {
      const ids = [...selectedIds];
      if (ids.length === 0) {
        return;
      }
      const confirmed = await askConfirm(
        "批量删除词条",
        `确定删除选中的 ${ids.length} 个词条吗？此操作不可恢复。`,
      );
      if (!confirmed) {
        return;
      }
      try {
        await deleteEntries(ids);
        selectedIds.clear();
        showToast(`已删除 ${ids.length} 个词条`);
      } catch (error) {
        console.error("Failed to delete entries", error);
        showToast(errorMessage(error));
      }
      await refresh();
    })();
  });

  entryPageSizeSelect.value = String(pageSize);
  entryPageSizeSelect.addEventListener("change", () => {
    const nextSize = Number(entryPageSizeSelect.value) || DEFAULT_ENTRY_PAGE_SIZE;
    const firstIndex = (currentPage - 1) * pageSize;
    pageSize = nextSize;
    currentPage = Math.floor(firstIndex / pageSize) + 1;
    try {
      window.localStorage.setItem(ENTRY_PAGE_SIZE_KEY, String(pageSize));
    } catch {
      // Page size preference is best-effort.
    }
    renderEntries();
  });
  entryPrevPageBtn.addEventListener("click", () => goToEntryPage(currentPage - 1));
  entryNextPageBtn.addEventListener("click", () => goToEntryPage(currentPage + 1));

  detailBackBtn.addEventListener("click", () => {
    detailEntryId = null;
    renderDetailView();
    entryList.scrollIntoView({ block: "start" });
  });

  getElement<HTMLButtonElement>("#batch-cancel-btn").addEventListener("click", () => {
    selectedIds.clear();
    void refresh();
  });

  await refresh();
}
