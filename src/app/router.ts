import { DEFAULT_ROUTE, NAV_ITEMS, type RouteId } from "../domain/models";

const VALID_ROUTES = new Set<string>(NAV_ITEMS.map((item) => item.id));

/** 解析 `#/overview` 形式的 hash；未知路径回退到总览。 */
export function parseHash(hash: string): RouteId {
  const path = hash.replace(/^#\/?/, "").split("?")[0].replace(/\/+$/, "");
  return VALID_ROUTES.has(path) ? (path as RouteId) : DEFAULT_ROUTE;
}

export function routeHref(route: RouteId): string {
  return `#/${route}`;
}

export function ensureInitialHash(): RouteId {
  if (!window.location.hash) {
    window.history.replaceState(null, "", routeHref(DEFAULT_ROUTE));
  }
  return parseHash(window.location.hash);
}

export function onRouteChange(listener: (route: RouteId) => void): () => void {
  const handler = () => listener(parseHash(window.location.hash));
  window.addEventListener("hashchange", handler);
  return () => window.removeEventListener("hashchange", handler);
}

export function navigate(route: RouteId): void {
  const href = routeHref(route);
  if (window.location.hash === href) return;
  window.location.hash = href;
}
