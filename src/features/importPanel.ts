import { listEntriesByWordbook } from "../db/repositories";
import type { ImportSourceType, SystemBookKind } from "../db/schema";
import { buildImportPlan, type ImportPlan } from "../domain/import";
import { parseImportText, type ParsedImportText } from "../domain/text";
import { executeImport } from "../services/importer";
import { enrichAndTranslateWordbook } from "../services/enrichment";
import { showToast } from "../ui/toast";

/** Upper bound for one imported text file (2 MB ≈ 100k short lines). */
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_INVALID_SHOWN = 50;

export interface ImportTargetBook {
  id: string;
  name: string;
  /** Set for built-in collection books （收藏 / 熟记 / 陌生）, which cannot be imported into. */
  systemKind?: SystemBookKind;
}

export interface ImportPanelOptions {
  getCurrentBook: () => ImportTargetBook | null;
  /** Called after a successful import so the wordbook panel can refresh. */
  onImported: () => Promise<void> | void;
}

function getElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return element;
}

function truncate(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
}

/**
 * Wire up the M2 import section: choose/paste/drag a one-word-per-line text,
 * preview the parsed plan (new / duplicate / invalid lines), then confirm.
 * Nothing is written until the user confirms.
 */
export function initImportPanel(options: ImportPanelOptions): { syncTarget: () => void } {
  const targetText = getElement<HTMLElement>("#import-target");
  const fileButton = getElement<HTMLButtonElement>("#import-file-btn");
  const fileInput = getElement<HTMLInputElement>("#import-file-input");
  const pasteButton = getElement<HTMLButtonElement>("#import-paste-btn");
  const pasteArea = getElement<HTMLElement>("#import-paste-area");
  const pasteText = getElement<HTMLTextAreaElement>("#import-text");
  const sourceInfo = getElement<HTMLElement>("#import-source-info");
  const dropzone = getElement<HTMLElement>("#import-dropzone");
  const parseButton = getElement<HTMLButtonElement>("#import-parse-btn");
  const clearButton = getElement<HTMLButtonElement>("#import-clear-btn");
  const preview = getElement<HTMLElement>("#import-preview");
  const statsList = getElement<HTMLUListElement>("#import-stats");
  const invalidWrap = getElement<HTMLElement>("#import-invalid-wrap");
  const invalidList = getElement<HTMLUListElement>("#import-invalid-list");
  const overwriteInput = getElement<HTMLInputElement>("#import-overwrite");
  const progressWrap = getElement<HTMLElement>("#import-progress-wrap");
  const progressBar = getElement<HTMLProgressElement>("#import-progress");
  const progressText = getElement<HTMLElement>("#import-progress-text");
  const resultText = getElement<HTMLElement>("#import-result");
  const cancelButton = getElement<HTMLButtonElement>("#import-cancel-btn");
  const confirmButton = getElement<HTMLButtonElement>("#import-confirm-btn");

  let storedText: string | null = null;
  let storedName = "";
  let storedSourceType: ImportSourceType = "file";
  let parsed: ParsedImportText | null = null;
  let plan: ImportPlan | null = null;
  let parsedBookId: string | null = null;
  let currentSource: { sourceType: ImportSourceType; fileName: string } = {
    sourceType: "paste",
    fileName: "",
  };
  let importing = false;
  let importDone = false;

  function resetPreview(): void {
    parsed = null;
    plan = null;
    parsedBookId = null;
    importDone = false;
    preview.hidden = true;
    progressWrap.hidden = true;
    resultText.textContent = "";
    confirmButton.disabled = true;
  }

  /** Reflect the currently open wordbook; invalidates a stale preview. */
  function syncTarget(): void {
    const book = options.getCurrentBook();
    targetText.textContent = book
      ? book.systemKind
        ? `导入到：${book.name}（系统单词本，自动汇总，不可直接导入）`
        : `导入到：${book.name}`
      : "导入到：未选择单词本（请先新建或打开一个单词本）";
    if (parsed && book?.id !== parsedBookId) {
      resetPreview();
    }
  }

  function updateConfirmState(): void {
    const writable = plan ? plan.newWords.length + plan.overwriteWords.length : 0;
    confirmButton.disabled = importing || importDone || writable === 0;
    confirmButton.textContent = writable > 0 ? `确认导入（${writable} 个）` : "确认导入";
  }

  function renderPreview(): void {
    if (!parsed || !plan) {
      return;
    }
    statsList.replaceChildren();
    const addStat = (text: string) => {
      const item = document.createElement("li");
      item.textContent = text;
      statsList.append(item);
    };
    addStat(`识别单词 ${parsed.candidates.length} 个`);
    if (overwriteInput.checked) {
      addStat(`其中已存在 ${plan.overwriteWords.length} 个，将覆盖拼写并保留已有信息`);
    } else {
      addStat(`其中已在单词本中 ${plan.duplicateWords.length} 个，将跳过`);
    }
    if (parsed.duplicateWithinText > 0) {
      addStat(`文本内重复已去重 ${parsed.duplicateWithinText} 行`);
    }
    if (parsed.ignoredLines > 0) {
      addStat(`空行与注释行已忽略 ${parsed.ignoredLines} 行`);
    }
    addStat(`无效行 ${parsed.invalidLines.length} 行`);

    invalidWrap.hidden = parsed.invalidLines.length === 0;
    invalidList.replaceChildren();
    for (const invalid of parsed.invalidLines.slice(0, MAX_INVALID_SHOWN)) {
      const item = document.createElement("li");
      item.textContent = `第 ${invalid.lineNumber} 行（${invalid.reason}）：${truncate(invalid.raw, 48)}`;
      invalidList.append(item);
    }
    if (parsed.invalidLines.length > MAX_INVALID_SHOWN) {
      const item = document.createElement("li");
      item.textContent = `……其余 ${parsed.invalidLines.length - MAX_INVALID_SHOWN} 行无效，请修正文本后重新导入`;
      invalidList.append(item);
    }

    updateConfirmState();
  }

  async function readFile(file: File, sourceType: "file" | "drag"): Promise<void> {
    if (file.size > MAX_IMPORT_BYTES) {
      showToast(`文件过大（上限 2 MB）：${file.name}`);
      return;
    }
    try {
      const text = await file.text();
      storedText = text;
      storedName = file.name;
      storedSourceType = sourceType;
      sourceInfo.textContent = `来源：${file.name}（${text.length} 字符）`;
      showToast(`已载入 ${file.name}，点击「解析预览」继续`);
    } catch (error) {
      console.error("Failed to read import file", error);
      showToast("读取文件失败，请检查文件后重试");
    }
  }

  async function handleParse(): Promise<void> {
    const book = options.getCurrentBook();
    if (!book) {
      showToast("请先新建或打开一个单词本，再导入文本");
      return;
    }
    if (book.systemKind) {
      showToast("系统单词本按收藏/熟记/陌生自动汇总，不能直接导入，请先打开一个普通单词本");
      return;
    }

    let text: string;
    if (!pasteArea.hidden && pasteText.value.trim()) {
      text = pasteText.value;
      currentSource = { sourceType: "paste", fileName: "" };
    } else if (storedText !== null) {
      text = storedText;
      currentSource = { sourceType: storedSourceType, fileName: storedName };
    } else {
      showToast("请先选择文本文件、粘贴文本，或拖入文件");
      return;
    }
    if (!text.trim()) {
      showToast("内容为空，无法导入");
      return;
    }

    try {
      const existing = await listEntriesByWordbook(book.id);
      parsed = parseImportText(text);
      parsedBookId = book.id;
      importDone = false;
      plan = buildImportPlan(
        parsed.candidates,
        new Set(existing.map((entry) => entry.normalizedHeadword)),
        overwriteInput.checked,
      );
      preview.hidden = false;
      progressWrap.hidden = true;
      resultText.textContent = "";
      renderPreview();
    } catch (error) {
      console.error("Failed to parse import text", error);
      showToast("解析失败，请稍后重试");
    }
  }

  async function handleConfirm(): Promise<void> {
    const book = options.getCurrentBook();
    if (!book || book.systemKind || !parsed || !plan || importing) {
      return;
    }
    importing = true;
    updateConfirmState();
    cancelButton.disabled = true;
    progressWrap.hidden = false;
    progressBar.max = 1;
    progressBar.value = 0;
    progressText.textContent = "正在导入…";
    resultText.textContent = "";

    try {
      const result = await executeImport({
        wordbookId: book.id,
        sourceType: currentSource.sourceType,
        fileName: currentSource.fileName,
        candidates: parsed.candidates,
        invalidCount: parsed.invalidLines.length,
        overwrite: overwriteInput.checked,
        onProgress: (processedCount, totalCount) => {
          progressBar.max = Math.max(totalCount, 1);
          progressBar.value = processedCount;
          progressText.textContent = `正在导入… ${processedCount}/${totalCount}`;
        },
      });
      importDone = true;
      const parts = [`新增 ${result.imported} 个`];
      if (result.overwritten > 0) {
        parts.push(`覆盖 ${result.overwritten} 个`);
      }
      if (result.skippedDuplicates > 0) {
        parts.push(`跳过重复 ${result.skippedDuplicates} 个`);
      }
      if (parsed.invalidLines.length > 0) {
        parts.push(`无效 ${parsed.invalidLines.length} 行未导入`);
      }
      const message = `导入完成：${parts.join("，")}。`;
      resultText.textContent = message;
      showToast(message);
      await options.onImported();
      // M3: newly imported words enter the enrichment queue automatically.
      if (navigator.onLine) {
        void enrichAndTranslateWordbook(book.id)
          .then(async ({ enrich: summary, translate }) => {
            const touched =
              summary.done +
              summary.cached +
              summary.notFound +
              summary.failed +
              translate.translatedLines;
            if (touched > 0) {
              showToast(
                `词条补全完成：成功 ${summary.done + summary.cached}，未找到 ${summary.notFound}，失败 ${summary.failed}，补全中文 ${translate.translatedLines} 条`,
              );
              await options.onImported();
            }
          })
          .catch(() => undefined);
      } else {
        resultText.textContent = `${message} 当前离线，联网后可在单词本中补全词条信息。`;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "导入失败";
      console.error("Import failed", error);
      resultText.textContent = `导入失败：${message}`;
      showToast(`导入失败：${message}`);
    } finally {
      importing = false;
      cancelButton.disabled = false;
      updateConfirmState();
    }
  }

  /* ------------------------------ Events ------------------------------ */

  fileButton.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) {
      void readFile(file, "file");
    }
  });

  pasteButton.addEventListener("click", () => {
    pasteArea.hidden = !pasteArea.hidden;
    pasteButton.setAttribute("aria-expanded", String(!pasteArea.hidden));
    if (!pasteArea.hidden) {
      pasteText.focus();
    }
  });

  for (const eventName of ["dragenter", "dragover"] as const) {
    dropzone.addEventListener(eventName, (event) => {
      event.preventDefault();
      dropzone.classList.add("is-dragging");
    });
  }
  dropzone.addEventListener("dragleave", () => {
    dropzone.classList.remove("is-dragging");
  });
  dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    dropzone.classList.remove("is-dragging");
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      void readFile(file, "drag");
    } else {
      showToast("未检测到文件，请拖入文本文件");
    }
  });

  parseButton.addEventListener("click", () => void handleParse());
  overwriteInput.addEventListener("change", () => {
    if (parsed && !importDone) {
      const book = options.getCurrentBook();
      if (book && book.id === parsedBookId) {
        void (async () => {
          const existing = await listEntriesByWordbook(book.id);
          plan = buildImportPlan(
            parsed?.candidates ?? [],
            new Set(existing.map((entry) => entry.normalizedHeadword)),
            overwriteInput.checked,
          );
          renderPreview();
        })();
      }
    }
  });

  confirmButton.addEventListener("click", () => void handleConfirm());
  cancelButton.addEventListener("click", () => resetPreview());
  clearButton.addEventListener("click", () => {
    pasteText.value = "";
    storedText = null;
    storedName = "";
    sourceInfo.textContent = "";
    resetPreview();
  });

  resetPreview();
  syncTarget();
  return { syncTarget };
}
