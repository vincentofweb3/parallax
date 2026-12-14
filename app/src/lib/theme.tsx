/**
 * Light and dark themes. The choice is saved under `parallax-theme`; with no
 * saved choice the site follows the system setting. index.html applies the
 * theme before first paint, so there is never a flash of the wrong one.
 *
 * Switching is animated: where the browser supports View Transitions the
 * new theme spreads out in a circle from the toggle; elsewhere every colour
 * cross-fades. Both are skipped when the user prefers reduced motion.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

export type Theme = "light" | "dark";

const STORAGE_KEY = "parallax-theme";
const THEME_COLOR: Record<Theme, string> = { dark: "#06070B", light: "#F6F7FB" };

interface ThemeContextValue {
  theme: Theme;
  /** Switch themes. `origin` is where the reveal starts, in viewport pixels. */
  toggle: (origin?: { x: number; y: number }) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readTheme(): Theme {
  const current = document.documentElement.dataset.theme;
  return current === "light" ? "light" : "dark";
}

function savedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === "light" || saved === "dark" ? saved : null;
  } catch {
    return null;
  }
}

function applyTheme(theme: Theme, save: boolean) {
  document.documentElement.dataset.theme = theme;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = THEME_COLOR[theme];
  }
  if (save) {
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Private mode: the choice lasts for this visit only.
    }
  }
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(readTheme);

  // Follow the system setting until the user picks a theme themselves.
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => {
      if (savedTheme()) return;
      const next: Theme = query.matches ? "light" : "dark";
      applyTheme(next, false);
      setTheme(next);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);

  const toggle = useCallback(
    (origin?: { x: number; y: number }) => {
      const next: Theme = theme === "dark" ? "light" : "dark";
      const commit = () => {
        applyTheme(next, true);
        flushSync(() => setTheme(next));
      };

      if (reducedMotion()) {
        commit();
        return;
      }

      if (typeof document.startViewTransition === "function") {
        const x = origin?.x ?? window.innerWidth - 40;
        const y = origin?.y ?? 32;
        const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        const transition = document.startViewTransition(commit);
        transition.ready
          .then(() => {
            document.documentElement.animate(
              { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
              { duration: 650, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" },
            );
          })
          .catch(() => undefined);
        return;
      }

      const root = document.documentElement;
      root.classList.add("theme-fade");
      commit();
      window.setTimeout(() => root.classList.remove("theme-fade"), 500);
    },
    [theme],
  );

  const value = useMemo(() => ({ theme, toggle }), [theme, toggle]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme must be used inside ThemeProvider");
  return value;
}
