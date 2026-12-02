// GitHub Pages のサブパス (/PeerTalk/) と Workers のルート配信の両方で
// /terms と /privacy を解決するための小さなルーター。

export type Route = "home" | "terms" | "privacy";

const BASE = import.meta.env.BASE_URL || "/";

export function currentRoute(): Route {
  const path = trimSlashes(window.location.pathname);
  const base = trimSlashes(BASE);

  let relative = path;
  if (base && (path === base || path.startsWith(`${base}/`))) {
    relative = path.slice(base.length);
  }
  relative = trimSlashes(relative);

  if (relative === "terms") return "terms";
  if (relative === "privacy") return "privacy";
  return "home";
}

export function routeHref(route: Route): string {
  if (route === "home") return BASE;
  return `${BASE}${route}`;
}

export function navigate(route: Route): void {
  const href = routeHref(route);
  window.history.pushState({ route }, "", href);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo({ top: 0, behavior: "auto" });
}

function trimSlashes(value: string): string {
  return value.replace(/^\/+/, "").replace(/\/+$/, "");
}
