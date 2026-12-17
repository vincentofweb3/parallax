import { useEffect } from "react";

import { Footer } from "./components/Footer";
import { Nav } from "./components/Nav";
import { useRoute, useScrollOnRoute } from "./lib/router";
import { Dashboard } from "./pages/Dashboard";
import { Docs } from "./pages/Docs";
import { Integrate } from "./pages/Integrate";
import { Landing } from "./pages/Landing";
import { Liar } from "./pages/Liar";
import { NotFound } from "./pages/NotFound";
import { Replay } from "./pages/Replay";

const TITLES = {
  home: "Parallax · The price guard for Stellar lending",
  feeds: "Live feeds · Parallax",
  liar: "Be the liar · Parallax",
  replay: "Attack replay · Parallax",
  integrate: "Integrate · Parallax",
  docs: "Docs · Parallax",
  missing: "Page not found · Parallax",
} as const;

export function App() {
  const route = useRoute();
  useScrollOnRoute(route);

  useEffect(() => {
    document.title = TITLES[route.page];
  }, [route.page]);

  let page;
  switch (route.page) {
    case "home":
      page = <Landing />;
      break;
    case "feeds":
      page = <Dashboard />;
      break;
    case "liar":
      page = <Liar />;
      break;
    case "replay":
      page = <Replay />;
      break;
    case "integrate":
      page = <Integrate />;
      break;
    case "docs":
      page = <Docs section={route.section} />;
      break;
    default:
      page = <NotFound />;
  }

  return (
    <>
      <a className="skip-link" href="#main" onClick={(e) => {
        e.preventDefault();
        document.getElementById("main")?.focus();
      }}>
        Skip to content
      </a>
      <Nav current={route.page} />
      <main id="main" tabIndex={-1} key={route.page} className="page">
        {page}
      </main>
      <Footer />
    </>
  );
}
