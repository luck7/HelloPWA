import { registerSW } from "virtual:pwa-register";
import { openVocabDatabase } from "./db/database";
import { countWordbooks } from "./db/repositories";
import { DB_NAME, DB_VERSION } from "./db/schema";
import "./style.css";
import { getConnectionStatus, getConnectionStatusLabel } from "./utils/network";

const APP_SHORT_NAME = "轻松单词";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{
    outcome: "accepted" | "dismissed";
    platform: string;
  }>;
}

function getElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);

  if (!element) {
    throw new Error(`Missing required element: ${selector}`);
  }

  return element;
}

const installButton = getElement<HTMLButtonElement>("#install-button");
const updateButton = getElement<HTMLButtonElement>("#update-button");
const statusBadge = getElement<HTMLSpanElement>("#connection-status");
const toast = getElement<HTMLDivElement>("#toast");
const wordbookCount = getElement<HTMLParagraphElement>("#wordbook-count");
const dbInfo = getElement<HTMLElement>("#settings-db-info");

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let toastTimer: number | undefined;

function showToast(message: string): void {
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.remove("is-visible");
  }, 4000);
}

function renderConnectionStatus(): void {
  const status = getConnectionStatus(navigator.onLine);
  statusBadge.textContent = getConnectionStatusLabel(status);
  statusBadge.dataset.status = status;
}

window.addEventListener("online", renderConnectionStatus);
window.addEventListener("offline", renderConnectionStatus);
renderConnectionStatus();

/* ---------- Tab navigation: 单词本 / 背单词 / 设置 ---------- */

type TabName = "wordbooks" | "study" | "settings";
const TAB_NAMES: TabName[] = ["wordbooks", "study", "settings"];

const navTabs = Array.from(document.querySelectorAll<HTMLAnchorElement>(".nav-tab"));
const panels = new Map<TabName, HTMLElement>();
for (const tab of TAB_NAMES) {
  panels.set(tab, getElement<HTMLElement>(`[data-panel="${tab}"]`));
}

function tabFromHash(): TabName {
  const hash = window.location.hash.replace(/^#/, "");
  return (TAB_NAMES as string[]).includes(hash) ? (hash as TabName) : "wordbooks";
}

function activateTab(tab: TabName): void {
  for (const link of navTabs) {
    if (link.dataset.tab === tab) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
  for (const [name, panel] of panels) {
    panel.hidden = name !== tab;
  }
}

window.addEventListener("hashchange", () => activateTab(tabFromHash()));
activateTab(tabFromHash());

/* ---------- Local storage (IndexedDB) initialization ---------- */

async function initLocalDatabase(): Promise<void> {
  try {
    await openVocabDatabase();
    const count = await countWordbooks();
    wordbookCount.textContent =
      count === 0 ? "本地数据库已就绪，暂无单词本。" : `本地数据库已就绪，共有 ${count} 个单词本。`;
    dbInfo.textContent = `${DB_NAME} · 版本 ${DB_VERSION}`;
  } catch (error) {
    console.error("Failed to initialize the local database", error);
    wordbookCount.textContent = "本地数据库初始化失败，数据将无法保存。";
    dbInfo.textContent = "初始化失败";
    showToast("本地数据库初始化失败，请检查浏览器控制台");
  }
}

void initLocalDatabase();

/* ---------- Install / update ---------- */

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event as BeforeInstallPromptEvent;
  installButton.hidden = false;
});

installButton.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;

  installButton.disabled = true;

  try {
    await deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    showToast(choice.outcome === "accepted" ? `已开始安装${APP_SHORT_NAME}` : "已取消安装");
  } catch (error) {
    console.error("Unable to start the install prompt", error);
    showToast("安装启动失败，请稍后重试");
  } finally {
    deferredInstallPrompt = null;
    installButton.hidden = true;
    installButton.disabled = false;
  }
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installButton.hidden = true;
  showToast(`${APP_SHORT_NAME}已安装`);
});

const updateServiceWorker = registerSW({
  immediate: true,
  onOfflineReady() {
    showToast("应用已缓存，可以离线使用");
  },
  onNeedRefresh() {
    updateButton.hidden = false;
    showToast("发现新版本，点击更新按钮刷新");
  },
  onRegisterError(error) {
    console.error("Service worker registration failed", error);
    showToast("离线缓存初始化失败，请检查浏览器控制台");
  },
});

updateButton.addEventListener("click", () => {
  updateButton.disabled = true;
  void updateServiceWorker(true).finally(() => {
    updateButton.disabled = false;
  });
});
