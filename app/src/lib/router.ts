/**
 * A tiny hash router. Hash routes keep the built site working from any
 * static host with no rewrite rules: `#/feeds`, `#/docs/checks`.
 */

import { useEffect, useState } from "react";

export type Page = "home" | "feeds" | "liar" | "replay" | "integrate" | "docs" | "missing";

export interface Route {
  page: Page;
  /** Optional in-page section, the second path segment. */
  section: string | null;
}

const PAGES: Record<string, Page> = {
  "": "home",
  feeds: "feeds",
  liar: "liar",
  replay: "replay",
  integrate: "integrate",
  docs: "docs",
};

export function parseHash(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const page = PAGES[parts[0] ?? ""] ?? "missing";
  return { page, section: parts[1] ?? null };
}

export function href(page: Exclude<Page, "missing">, section?: string): string {
  const path = page === "home" ? "" : page;
  return `#/${path}${section ? `/${section}` : ""}`;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

/** Scroll to the route's section, or to the top when the page changes. */
export function useScrollOnRoute(route: Route): void {
  useEffect(() => {
    if (route.section) {
      // Wait a frame so the page has rendered its sections.
      const id = route.section;
      requestAnimationFrame(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    } else {
      // Jump, don't glide: a new page should open at its top at once.
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, [route.page, route.section]);
}
