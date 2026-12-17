import { REPO_URL, deployment } from "../lib/network";
import { href } from "../lib/router";
import { LogoMark } from "./Logo";

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap">
        <div className="footer__grid">
          <div className="footer__brand">
            <a href="#/" className="logo">
              <LogoMark />
              <span>Parallax</span>
            </a>
            <p>The price guard for Stellar lending. A median of independent oracles, or no price at all.</p>
            <div className="footer__chips">
              <span className="chip">
                <span className="dot dot--drift" aria-hidden="true" />
                {deployment ? "Live on testnet" : "Testnet preview"}
              </span>
              <span className="chip">Open source · MIT</span>
            </div>
          </div>
          <nav aria-label="Product">
            <h2>Product</h2>
            <ul>
              <li><a href="#/">Overview</a></li>
              <li><a href={href("feeds")}>Live feeds</a></li>
              <li><a href={href("liar")}>Be the liar</a></li>
              <li><a href={href("replay")}>Attack replay</a></li>
              <li><a href={href("integrate")}>Integrate</a></li>
            </ul>
          </nav>
          <nav aria-label="Developers">
            <h2>Developers</h2>
            <ul>
              <li><a href={href("docs")}>Documentation</a></li>
              <li><a href={href("integrate")}>Quick start</a></li>
              <li><a href={href("docs", "events")}>Refusal events</a></li>
              <li><a href={REPO_URL} target="_blank" rel="noreferrer">Source code</a></li>
            </ul>
          </nav>
          <nav aria-label="Trust">
            <h2>Trust</h2>
            <ul>
              <li><a href={href("docs", "status")}>What's built, what's demo</a></li>
              <li><a href={href("docs", "status")}>Audit status</a></li>
              <li><a href={href("docs", "admin")}>Settings and timelock</a></li>
              <li><a href={href("docs", "faq")}>Questions</a></li>
            </ul>
          </nav>
        </div>
        <div className="footer__bottom">
          <span>© 2026 Parallax contributors</span>
          <span className="footer__built">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6" stroke="var(--accent)" strokeWidth="1.4" strokeDasharray="2 2" />
              <circle cx="8" cy="8" r="1.6" fill="var(--accent)" />
            </svg>
            Built on Stellar
          </span>
        </div>
        <p className="footer__legal">
          This is independent software, not affiliated with, sponsored or endorsed by the Stellar Development
          Foundation. Parallax has not been audited; don't use it with real funds.
        </p>
      </div>
    </footer>
  );
}
