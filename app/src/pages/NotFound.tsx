import { href } from "../lib/router";

export function NotFound() {
  return (
    <section className="wrap not-found">
      <div className="not-found__orbit" aria-hidden="true">
        <span />
        <span />
      </div>
      <p className="eyebrow">404</p>
      <h1>This page drifted out of orbit.</h1>
      <p className="lead">The address doesn't match any page. Pick one of these instead.</p>
      <div className="not-found__links">
        <a className="btn btn--primary" href="#/">Go to the overview</a>
        <a className="btn btn--ghost" href={href("feeds")}>Live feeds</a>
        <a className="btn btn--ghost" href={href("docs")}>Docs</a>
      </div>
    </section>
  );
}
