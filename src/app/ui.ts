import { DEVICE_STATUS_LABELS, type DeviceStatus } from "../domain/models";

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char];
  });
}

export function formatDateTime(timestamp: number): string {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(timestamp));
}

export function deviceStatusBadge(status: DeviceStatus): string {
  const label = DEVICE_STATUS_LABELS[status];
  return `<span class="status-pill" data-device-status="${status}">${escapeHtml(label)}</span>`;
}

export function renderLoading(message = "正在读取本地数据…"): string {
  return `
    <div class="state-panel" role="status" aria-live="polite">
      <span class="state-icon" aria-hidden="true">◌</span>
      <h2>${escapeHtml(message)}</h2>
      <p>首次运行会在本地 IndexedDB 中建立数据表并载入演示数据。</p>
    </div>
  `;
}

export function renderError(message: string): string {
  return `
    <div class="state-panel state-error" role="alert">
      <span class="state-icon" aria-hidden="true">!</span>
      <h2>本地数据初始化失败</h2>
      <p>${escapeHtml(message)}</p>
      <p class="state-hint">请检查浏览器是否允许本站点使用 IndexedDB（隐私模式或站点数据限制可能导致不可用）。</p>
      <button class="button button-secondary" type="button" data-action="retry-init">重试</button>
    </div>
  `;
}

export function renderEmpty(title: string, description: string): string {
  return `
    <div class="state-panel state-empty">
      <span class="state-icon" aria-hidden="true">◇</span>
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(description)}</p>
    </div>
  `;
}

export function renderMilestoneNotice(milestone: string, detail: string): string {
  return `
    <div class="milestone-note">
      <span class="milestone-tag">${escapeHtml(milestone)}</span>
      <span>${escapeHtml(detail)}</span>
    </div>
  `;
}

export function createToaster(element: HTMLElement, duration = 4000): (message: string) => void {
  let timer: number | undefined;
  return (message: string) => {
    element.textContent = message;
    element.classList.add("is-visible");
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      element.classList.remove("is-visible");
    }, duration);
  };
}
