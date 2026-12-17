import { useEffect, useState } from "react";

import { deployment } from "../lib/network";
import { href, type Page } from "../lib/router";
import { Logo } from "./Logo";
import { ThemeToggle } from "./ThemeToggle";

const LINKS: { page: Exclude<Page, "missing" | "home">; label: string }[] = [
  { page: "feeds", label: "Live feeds" },
  { page: "liar", label: "Be the liar" },
  { page: "replay", label: "Attack replay" },
  { page: "integrate", label: "Integrate" },
  { page: "docs", label: "Docs" },
];

export function Nav({ current }: { current: Page }) {
  const [open, setOpen] = useState(false);

  // Close the mobile menu whenever the page changes.
  useEffect(() => setOpen(false), [current]);

  const chip = deployment ? "Testnet · live contracts" : "Testnet · demo data";

  return (
    <header className={`nav${open ? " nav--open" : ""}`}>
      <nav className="nav__inner wrap" aria-label="Main">
        <Logo />
        <button
          type="button"
          className="nav__menu-button"
          aria-expanded={open}
          aria-controls="nav-links"
          onClick={() => setOpen((v) => !v)}
        >
          <span className="visually-hidden">{open ? "Close menu" : "Open menu"}</span>
          <span className="nav__burger" aria-hidden="true" />
        </button>
        <div className="nav__links" id="nav-links">
          {LINKS.map((l) => (
            <a key={l.page} href={href(l.page)} aria-current={current === l.page ? "page" : undefined}>
              {l.label}
            </a>
          ))}
        </div>
        <div className="nav__end">
          <span className={`chip ${deployment ? "chip--accent" : "chip--drift"} nav__chip`}>
            <span className="dot" aria-hidden="true" />
            {chip}
          </span>
          <ThemeToggle />
          <a className={`btn ${current === "home" ? "btn--ghost" : "btn--primary"} btn--small nav__cta`} href={href("feeds")}>
            Open dashboard
          </a>
        </div>
      </nav>
    </header>
  );
}
