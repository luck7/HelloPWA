import { registerSW } from "virtual:pwa-register";
import "./style.css";
import { renderNav, renderPage, type AppData } from "./app/pages";
import { ensureInitialHash, onRouteChange } from "./app/router";
import { createToaster, renderError, renderLoading } from "./app/ui";
import { NAV_ITEMS, type RouteId } from "./domain/models";
import {
  devices,
  getStats,
  initializeDatabase,
  overpasses,
  satellites,
  stations,
  tasks,
  templates,
} from "./storage/repositories";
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
  if (!element) throw new Error(`Missing required element: ${selector}`);
  return element;
}

const installButton = getElement<HTMLButtonElement>("#install-button");
const updateButton = getElement<HTMLButtonElement>("#update-button");
const statusBadge = getElement<HTMLSpanElement>("#connection-status");
const appNav = getElement<HTMLElement>("#app-nav");
const appMain = getElement<HTMLElement>("#app-main");
const toast = getElement<HTMLDivElement>("#toast");
const showToast = createToaster(toast);

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let activeRoute: RouteId = ensureInitialHash();
let appData: AppData | null = null;
let initError: string | null = null;

function renderCurrentPage(): void {
  appNav.innerHTML = renderNav(activeRoute);
  const navItem = NAV_ITEMS.find((item) => item.id === activeRoute);
  document.title = navItem
    ? `${navItem.label} · 星枢 OrbitHub`
    : "星枢 OrbitHub · 卫星地面运维管理";

  if (initError) {
    appMain.innerHTML = renderError(initError);
  } else if (!appData) {
    appMain.innerHTML = renderLoading();
  } else {
    appMain.innerHTML = renderPage(activeRoute, appData);
  }
}

async function loadData(): Promise<void> {
  appData = null;
  initError = null;
  renderCurrentPage();

  try {
    await initializeDatabase();
    const [satelliteList, stationList, deviceList, overpassList, taskList, templateList, stats] =
      await Promise.all([
        satellites.list(),
        stations.list(),
        devices.list(),
        overpasses.list(),
        tasks.list(),
        templates.list(),
        getStats(),
      ]);

    appData = {
      satellites: satelliteList,
      stations: stationList,
      devices: deviceList,
      overpasses: overpassList,
      tasks: taskList,
      templates: templateList,
      stats,
    };
  } catch (error) {
    initError = error instanceof Error ? error.message : "未知错误，请稍后重试";
    console.error("Unable to initialize local database", error);
    showToast("本地数据加载失败");
  }

  renderCurrentPage();
}

appMain.addEventListener("click", (event) => {
  const target = event.target as HTMLElement | null;
  if (target?.closest('[data-action="retry-init"]')) {
    void loadData();
  }
});

onRouteChange((route) => {
  activeRoute = route;
  renderCurrentPage();
  window.scrollTo({ top: 0 });
});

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
    showToast(choice.outcome === "accepted" ? "已开始安装星枢 OrbitHub" : "已取消安装");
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
  showToast("星枢 OrbitHub 已安装");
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

void loadData();
