import { registerSW } from "virtual:pwa-register";
import "./style.css";
import { getConnectionStatus, getConnectionStatusLabel } from "./utils/network";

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
    showToast(choice.outcome === "accepted" ? "已开始安装 HelloPWA" : "已取消安装");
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
  showToast("HelloPWA 已安装");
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
