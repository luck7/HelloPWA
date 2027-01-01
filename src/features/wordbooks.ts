import {
  createEntry,
  deleteEntries,
  deleteEntry,
  deleteWordbook,
  listEntriesByWordbook,
  listWordbooksWithStats,
  updateEntry,
  updateWordbook,
  type WordbookWithStats,
} from "../db/repositories";
import type { Mastery, Wordbook, WordEntry } from "../db/schema";
import { entryMatchesQuery, sortEntries, splitLines, type EntrySortMode } from "../domain/entries";
import { normalizeHeadword } from "../domain/text";
import { showToast } from "../ui/toast";
import { initImportPanel } from "./importPanel";

/** localStorage key remembering which wordbook is currently open. */
const CURRENT_BOOK_KEY = "easy-vocab:currentWordbookId";

const MASTERY_LABEL: Record<Mastery, string> = {
  new: "未学习",
  mastered: "已熟记",
  unknown: "陌生",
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
  const selectAll = getElement<HTMLInputElement>("#select-all-entries");
  const batchBar = getElement<HTMLElement>("#batch-bar");
  const batchCount = getElement<HTMLElement>("#batch-count");

  const wordbookDialog = getElement<HTMLDialogElement>("#wordbook-dialog");
  const wordbookForm = getElement<HTMLFormElement>("#wordbook-form");
  const wordbookDialogTitle = getElement<HTMLElement>("#wordbook-dialog-title");
  const wordbookNameInput = getElement<HTMLInputElement>("#wordbook-name");
  const wordbookDescriptionInput = getElement<HTMLInputElement>("#wordbook-description");

  const entryDialog = getElement<HTMLDialogElement>("#entry-dialog");
  const entryForm = getElement<HTMLFormElement>("#entry-form");
  const entryDialogTitle = getElement<HTMLElement>("#entry-dialog-title");
  const headwordInput = getElement<HTMLInputElement>("#entry-headword");
  const phoneticInput = getElement<HTMLInputElement>("#entry-phonetic");
  const posInput = getElement<HTMLInputElement>("#entry-pos");
  const definitionsInput = getElement<HTMLTextAreaElement>("#entry-definitions");
  const examplesInput = getElement<HTMLTextAreaElement>("#entry-examples");
  const noteInput = getElement<HTMLTextAreaElement>("#entry-note");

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
  let sort: EntrySortMode = "headword";
  const selectedIds = new Set<string>();
  let editingWordbookId: string | null = null;
  let editingEntryId: string | null = null;
  let confirmResolver: ((confirmed: boolean) => void) | null = null;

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
    const filtered = entriesCache.filter((entry) => entryMatchesQuery(entry, query));
    return sortEntries(filtered, sort);
  }

  const importPanel = initImportPanel({
    getCurrentBook: () => {
      const current = currentBook();
      return current ? { id: current.wordbook.id, name: current.wordbook.name } : null;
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
      top.append(createElement("h3", "wb-name", wordbook.name));
      if (isCurrent) {
        top.append(createElement("span", "current-badge", "当前"));
      }
      card.append(top);

      card.append(
        createElement("p", "wb-meta", `${entryCount} 个词条 · 未熟记 ${unmasteredCount}`),
      );
      if (wordbook.description) {
        card.append(createElement("p", "wb-desc", wordbook.description));
      }

      const actions = createElement("div", "card-actions");
      const openButton = makeButton(
        isCurrent ? "当前单词本" : "打开",
        `button button-sm ${isCurrent ? "button-secondary" : "button-primary"}`,
        () => void openWordbook(wordbook.id),
      );
      openButton.disabled = isCurrent;
      actions.append(
        openButton,
        makeButton("重命名", "button button-secondary button-sm", () =>
          openWordbookDialog(wordbook),
        ),
        makeButton("删除", "button button-danger button-sm", () => void removeWordbook(item)),
      );
      card.append(actions);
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

    entryList.replaceChildren();
    for (const entry of visible) {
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

    // Batch bar + select-all state.
    batchBar.hidden = selectedIds.size === 0;
    batchCount.textContent = `已选 ${selectedIds.size} 个`;
    const selectedVisible = visible.filter((entry) => selectedIds.has(entry.id)).length;
    selectAll.checked = visible.length > 0 && selectedVisible === visible.length;
    selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
  }

  function renderEntryRow(entry: WordEntry): HTMLElement {
    const isSelected = selectedIds.has(entry.id);
    const row = createElement("div", `entry-row${isSelected ? " is-selected" : ""}`);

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
    row.append(checkLabel);

    const main = createElement("div", "entry-main");
    const head = createElement("div", "entry-head");
    head.append(createElement("span", "entry-word", entry.headword));
    if (entry.favorite) {
      const star = createElement("span", "fav-star", "★");
      star.title = "已收藏";
      star.setAttribute("aria-label", "已收藏");
      head.append(star);
    }
    if (entry.phonetic) {
      head.append(createElement("span", "entry-phonetic", entry.phonetic));
    }
    if (entry.partOfSpeech) {
      head.append(createElement("span", "entry-pos", entry.partOfSpeech));
    }
    main.append(head);

    main.append(
      createElement(
        "p",
        "entry-defs",
        entry.definitions.length > 0 ? entry.definitions.join("；") : "暂无释义",
      ),
    );
    if (entry.note) {
      main.append(createElement("p", "entry-note", `笔记：${entry.note}`));
    }
    row.append(main);

    const badge = createElement("span", "mastery-badge", MASTERY_LABEL[entry.mastery]);
    badge.dataset.mastery = entry.mastery;
    row.append(badge);

    const actions = createElement("div", "row-actions");
    actions.append(
      makeButton("编辑", "button button-secondary button-sm", () => openEntryDialog(entry)),
      makeButton("删除", "button button-danger button-sm", () => void removeEntry(entry)),
    );
    row.append(actions);
    return row;
  }

  function renderCurrentBook(): void {
    const current = currentBook();
    currentSection.hidden = !current;
    if (!current) {
      return;
    }
    currentBookName.textContent = current.wordbook.name;
    const desc = current.wordbook.description ? ` · ${current.wordbook.description}` : "";
    currentBookMeta.textContent = `共 ${current.entryCount} 个词条 · 未熟记 ${current.unmasteredCount} · 已熟记 ${current.entryCount - current.unmasteredCount}${desc}`;
    renderEntries();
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
        currentId = books[0]?.wordbook.id ?? null;
        selectedIds.clear();
        persistCurrent();
      }
      entriesCache = currentId ? await listEntriesByWordbook(currentId) : [];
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

  function openEntryDialog(entry: WordEntry | null): void {
    editingEntryId = entry?.id ?? null;
    entryDialogTitle.textContent = entry ? "编辑词条" : "新增单词";
    headwordInput.value = entry?.headword ?? "";
    phoneticInput.value = entry?.phonetic ?? "";
    posInput.value = entry?.partOfSpeech ?? "";
    definitionsInput.value = entry?.definitions.join("\n") ?? "";
    examplesInput.value = entry?.examples.join("\n") ?? "";
    noteInput.value = entry?.note ?? "";
    openDialog(entryDialog, headwordInput);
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

  getElement<HTMLButtonElement>("#new-entry-btn").addEventListener("click", () =>
    openEntryDialog(null),
  );
  entrySearch.addEventListener("input", () => {
    query = entrySearch.value;
    renderEntries();
  });
  entrySort.addEventListener("change", () => {
    sort = (entrySort.value as EntrySortMode) || "headword";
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
      const input = {
        headword: headwordInput.value,
        phonetic: phoneticInput.value,
        partOfSpeech: posInput.value,
        definitions: splitLines(definitionsInput.value),
        examples: splitLines(examplesInput.value),
        note: noteInput.value,
      };
      try {
        if (editingEntryId) {
          await updateEntry(editingEntryId, input);
          showToast("词条已更新");
        } else {
          await createEntry(currentId, input);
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

  selectAll.addEventListener("change", () => {
    for (const entry of visibleEntries()) {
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

  getElement<HTMLButtonElement>("#batch-cancel-btn").addEventListener("click", () => {
    selectedIds.clear();
    void refresh();
  });

  await refresh();
}
