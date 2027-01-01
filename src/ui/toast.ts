/**
 * Shared Toast feedback. The `#toast` element lives in `index.html`; this
 * module owns showing messages so feature code does not need DOM lookups.
 */
let toastTimer: number | undefined;

export function showToast(message: string): void {
  const toast = document.querySelector<HTMLDivElement>("#toast");
  if (!toast) {
    return;
  }
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.remove("is-visible");
  }, 4000);
}
